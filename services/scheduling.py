"""Scheduling workflows backed by the database.

Every function changes the session but never commits: the caller (an API
request, a script, a test) decides when the whole unit of work is saved.
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from db import models as db
from optimizer import engine
from optimizer.models import ScheduleResult
from optimizer.timeutils import employee_is_available
from services.callouts import exclusions_for_callouts
from services.locks import solver_locks
from services.errors import ConflictError
from services.loading import WeekInputs, load_restaurant, load_week
from services.weeks import week_bounds


class EngineValidationError(RuntimeError):
    """The engine returned a schedule that broke a rule. This is a bug."""


class StaleScheduleError(RuntimeError):
    """The schedule changed since it was loaded, or its base is no longer published."""


class ShortagesNotAcceptedError(ValueError):
    """Publishing a schedule with shortages needs the manager's confirmation."""


@dataclass(frozen=True)
class DraftOutcome:
    """The engine's result and, if a schedule was found, the saved draft."""

    result: ScheduleResult
    schedule: db.Schedule | None


def next_revision_number(session: Session, inputs: WeekInputs) -> int:
    latest = session.scalar(
        select(func.max(db.Schedule.revision_number)).where(
            db.Schedule.restaurant_id == inputs.restaurant_id,
            db.Schedule.period_start == inputs.period_start,
        )
    )
    return (latest or 0) + 1


def save_revision(
    session: Session,
    inputs: WeekInputs,
    result: ScheduleResult,
    based_on: db.Schedule | None = None,
) -> db.Schedule:
    """Save an engine result as a new draft revision with its assignments."""
    if result.assignments is None:
        raise ValueError("There is no schedule to save.")
    if result.validation_errors:
        raise EngineValidationError(
            "The engine returned a schedule that breaks a rule: "
            + "; ".join(result.validation_errors)
        )

    schedule = db.Schedule(
        restaurant_id=inputs.restaurant_id,
        period_start=inputs.period_start,
        period_end=inputs.period_end,
        revision_number=next_revision_number(session, inputs),
        based_on_id=based_on.id if based_on else None,
        status="draft",
        solver_status=result.status,
        fully_covered=result.fully_covered,
        shortages=[
            {"shift_id": s.shift_id, "role": s.role, "missing": s.missing}
            for s in result.shortages
        ],
        objective_values=dict(result.objective_values or {}),
        schedule_metrics=dict(result.schedule_metrics or {}),
        assignment_changes=result.assignment_changes,
    )
    session.add(schedule)
    session.flush()

    session.add_all(
        db.Assignment(
            restaurant_id=inputs.restaurant_id,
            schedule_id=schedule.id,
            shift_id=shift_id,
            employee_id=employee_id,
            skill_id=inputs.skill_ids[role],
        )
        for shift_id, roles in sorted(result.assignments.items())
        for role, employee_ids in roles.items()
        for employee_id in sorted(employee_ids)
    )
    session.flush()
    return schedule


def generate_draft(
    session: Session,
    restaurant_id: int,
    week_start: date,
    deterministic: bool = False,
) -> DraftOutcome:
    """Build a new draft schedule for one week from the stored restaurant data.

    The draft is saved as the next revision for that week. If no schedule is
    possible, nothing is saved and the engine's result explains why.
    The caller decides when to commit.
    """
    restaurant = load_restaurant(session, restaurant_id)
    period_start, period_end = week_bounds(week_start, ZoneInfo(restaurant.timezone))
    inputs = load_week(session, restaurant_id, period_start, period_end)

    locked, excluded = solver_locks(inputs.locked, inputs.kept_off)
    result = engine.generate(
        employees=inputs.employees,
        shifts=inputs.shifts,
        policy=inputs.policy,
        outside_assignments=inputs.outside_assignments,
        locked_assignments=locked,
        excluded_assignments=excluded,
        scheduling_timezone=inputs.timezone,
        deterministic=deterministic,
    )

    if result.assignments is None:
        return DraftOutcome(result=result, schedule=None)

    return DraftOutcome(result=result, schedule=save_revision(session, inputs, result))


def schedule_assignments(
    session: Session,
    schedule_id: int,
) -> dict[int, dict[str, list[int]]]:
    """A saved revision's assignments in the engine's format."""
    schedule: dict[int, dict[str, list[int]]] = {}
    for shift_id, role, employee_id in session.execute(
        select(db.Assignment.shift_id, db.Skill.name, db.Assignment.employee_id)
        .join(db.Skill, db.Skill.id == db.Assignment.skill_id)
        .where(db.Assignment.schedule_id == schedule_id)
        .order_by(db.Assignment.shift_id, db.Assignment.employee_id)
    ):
        schedule.setdefault(shift_id, {}).setdefault(role, []).append(employee_id)
    return schedule


# Publishing

def current_published(
    session: Session,
    restaurant_id: int,
    period_start: datetime,
) -> db.Schedule | None:
    return session.scalars(
        select(db.Schedule).where(
            db.Schedule.restaurant_id == restaurant_id,
            db.Schedule.period_start == period_start,
            db.Schedule.status == "published",
        )
    ).one_or_none()


def publish_schedule(
    session: Session,
    schedule_id: int,
    expected_row_version: int,
    accept_shortages: bool = False,
    now: datetime | None = None,
) -> db.Schedule:
    """Publish a draft and archive the week's current published revision.

    Both happen in the caller's transaction, so the week is never left with
    zero or two published revisions.

    `expected_row_version` is the version the manager was looking at. If the
    draft changed since then, publishing is refused.
    """
    schedule = session.get(db.Schedule, schedule_id)
    if schedule is None:
        raise LookupError("That schedule no longer exists. Reload the page.")
    if schedule.row_version != expected_row_version:
        raise StaleScheduleError(
            "This schedule just changed. Reload and try again."
        )
    if schedule.status != "draft":
        raise ValueError(f"Only drafts can be published; this one is {schedule.status}.")
    # FROM_UPLOAD: people placed from an uploaded schedule (services.placing),
    # checked by the engine's validator before saving, like a solver result.
    if schedule.solver_status not in ("OPTIMAL", "FEASIBLE", "FROM_UPLOAD"):
        raise ValueError("Only schedules the engine completed can be published.")

    missing = sum(shortage["missing"] for shortage in schedule.shortages)
    if missing and not accept_shortages:
        raise ShortagesNotAcceptedError(
            f"{missing} {'spot is' if missing == 1 else 'spots are'} open. Publish anyway?"
        )

    published = current_published(session, schedule.restaurant_id, schedule.period_start)

    if schedule.based_on_id is not None and (
        published is None or published.id != schedule.based_on_id
    ):
        raise StaleScheduleError(
            "The schedule changed since this was made. Update it again."
        )

    if published is not None:
        published.status = "archived"
        session.flush()  # free the "one published per week" slot first

    schedule.status = "published"
    schedule.published_at = now or datetime.now(timezone.utc)
    session.flush()
    return schedule


# Call-outs

def record_absence(
    session: Session,
    restaurant_id: int,
    employee_id: int,
    shift_id: int,
    rest_of_day: bool = True,
    note: str | None = None,
) -> db.Absence:
    """Record that an employee can't work a shift they're published on."""
    shift = session.get(db.Shift, shift_id)
    if shift is None or shift.restaurant_id != restaurant_id:
        raise LookupError("That shift no longer exists. Reload the page.")
    if shift.status != "active":
        raise ValueError("That shift was cancelled, so there is nothing to call out of.")

    published = session.scalars(
        select(db.Schedule).where(
            db.Schedule.restaurant_id == restaurant_id,
            db.Schedule.status == "published",
            db.Schedule.period_start <= shift.starts_at,
            db.Schedule.period_end > shift.starts_at,
        )
    ).one_or_none()
    if published is None:
        raise ValueError("There is no published schedule for that shift's week.")

    scheduled = session.scalar(
        select(func.count()).where(
            db.Assignment.schedule_id == published.id,
            db.Assignment.shift_id == shift_id,
            db.Assignment.employee_id == employee_id,
        )
    )
    if not scheduled:
        raise ValueError(
            "They aren't on this shift."
        )

    absence = db.Absence(
        restaurant_id=restaurant_id,
        employee_id=employee_id,
        shift_id=shift_id,
        rest_of_day=rest_of_day,
        note=note,
    )
    try:
        with session.begin_nested():
            session.add(absence)
            session.flush()
    except IntegrityError:
        raise ValueError(
            f"A call-out for employee {employee_id} on shift {shift_id} is already recorded."
        ) from None
    return absence


def cancel_absence(session: Session, restaurant_id: int, absence_id: int) -> None:
    """Remove a recorded call-out, e.g. when the person can work after all.

    Future repairs stop taking it into account. A repair that was already
    published stays as it is: publishing a new repair is the way to change it.
    """
    absence = session.get(db.Absence, absence_id)
    if absence is None or absence.restaurant_id != restaurant_id:
        raise LookupError("That call-out no longer exists. Reload the page.")
    session.delete(absence)
    session.flush()


def week_callouts(session: Session, inputs: WeekInputs):
    """Absences affecting the week, as (employee_id, shift, rest_of_day).

    Includes call-outs from the day before the week, since "rest of day"
    can reach past midnight into Monday morning.
    """
    rows = session.execute(
        select(db.Absence.employee_id, db.Shift, db.Absence.rest_of_day)
        .join(db.Shift, db.Shift.id == db.Absence.shift_id)
        .where(
            db.Absence.restaurant_id == inputs.restaurant_id,
            db.Shift.starts_at >= inputs.period_start - timedelta(days=1),
            db.Shift.starts_at < inputs.period_end,
        )
        .order_by(db.Absence.id)
    ).all()
    return [(employee_id, shift, rest_of_day) for employee_id, shift, rest_of_day in rows]


def full_original_schedule(
    session: Session,
    schedule_id: int,
    inputs: WeekInputs,
) -> dict[int, dict[str, list[int]]]:
    """A saved revision in the engine's repair format: every shift and role.

    Staff can change after publishing. Anyone who is now inactive, no longer
    has the role, or is no longer available for the shift is left out, so the
    repair fills their place (and the saved repair lists them as taken off).
    """
    saved = schedule_assignments(session, schedule_id)
    employees = {employee.id: employee for employee in inputs.employees}

    def still_fits(employee_id: int, shift, role: str) -> bool:
        employee = employees.get(employee_id)
        return (
            employee is not None
            and role in employee.skills
            and employee_is_available(employee, shift, inputs.timezone)
        )

    return {
        shift.id: {
            requirement.skill: [
                employee_id
                for employee_id in saved.get(shift.id, {}).get(requirement.skill, [])
                if still_fits(employee_id, shift, requirement.skill)
            ]
            for requirement in shift.requirements
        }
        for shift in inputs.shifts
    }


def repair_published(
    session: Session,
    restaurant_id: int,
    week_start: date,
    deterministic: bool = False,
    cover: "tuple[int, str, int] | None" = None,
) -> DraftOutcome:
    """Repair the week's published schedule using every recorded call-out.

    The repair is saved as a new draft based on the published revision. The
    published revision stays in place until the repair is published.

    `cover` is (shift_id, role, employee_id): the person the manager chose
    to fill a gap (see services/options.py). They're locked into that slot.
    """
    restaurant = load_restaurant(session, restaurant_id)
    period_start, period_end = week_bounds(week_start, ZoneInfo(restaurant.timezone))
    inputs = load_week(session, restaurant_id, period_start, period_end)

    published = current_published(session, restaurant_id, period_start)
    if published is None:
        raise LookupError("There is no published schedule for that week to repair.")

    excluded = exclusions_for_callouts(
        week_callouts(session, inputs), inputs.shifts, inputs.timezone
    )

    locked, excluded = solver_locks(
        inputs.locked, inputs.kept_off, excluded,
        {cover[0]: {cover[1]: [cover[2]]}} if cover else None,
    )
    result = engine.repair(
        employees=inputs.employees,
        shifts=inputs.shifts,
        policy=inputs.policy,
        original_schedule=full_original_schedule(session, published.id, inputs),
        outside_assignments=inputs.outside_assignments,
        locked_assignments=locked,
        excluded_assignments=excluded,
        scheduling_timezone=inputs.timezone,
        deterministic=deterministic,
    )

    if result.assignments is None:
        return DraftOutcome(result=result, schedule=None)

    return DraftOutcome(
        result=result,
        schedule=save_revision(session, inputs, result, based_on=published),
    )


def fill_draft(
    session: Session,
    restaurant_id: int,
    schedule_id: int,
    deterministic: bool = False,
) -> DraftOutcome:
    """Fill a draft's empty seats, keeping everyone already in it where they are.

    Used for drafts made from an uploaded schedule: the people the manager's
    paper named are locked in place, and the solver only staffs what's left.
    Saved as a new draft that replaces this one (same base, so it can be published).
    """
    draft = session.get(db.Schedule, schedule_id)
    if draft is None or draft.restaurant_id != restaurant_id:
        raise LookupError("That schedule no longer exists. Reload the page.")
    if draft.status != "draft":
        raise ConflictError("Only a draft can be filled. Use Update schedule for a published one.")

    inputs = load_week(session, restaurant_id, draft.period_start, draft.period_end)
    kept = full_original_schedule(session, draft.id, inputs)
    # Everyone already on the draft stays put, as do the manager's locks.
    locked, excluded = solver_locks(
        inputs.locked, inputs.kept_off, None,
        {shift_id: {role: ids for role, ids in roles.items() if ids} for shift_id, roles in kept.items()},
    )
    result = engine.repair(
        employees=inputs.employees,
        shifts=inputs.shifts,
        policy=inputs.policy,
        original_schedule=kept,
        outside_assignments=inputs.outside_assignments,
        locked_assignments=locked,
        excluded_assignments=excluded,
        scheduling_timezone=inputs.timezone,
        deterministic=deterministic,
    )
    if result.assignments is None:
        return DraftOutcome(result=result, schedule=None)
    # The filled draft replaces this one, so it builds on what this one built on
    # (the published revision, or nothing yet): publishing checks exactly that.
    based_on = session.get(db.Schedule, draft.based_on_id) if draft.based_on_id else None
    return DraftOutcome(
        result=result, schedule=save_revision(session, inputs, result, based_on=based_on)
    )


def restore_version(
    session: Session,
    restaurant_id: int,
    schedule_id: int,
    deterministic: bool = False,
) -> DraftOutcome:
    """Bring back an older version of a week as a new draft, ready to publish.

    The old version is the starting point and the solver changes as little as
    it can: people who can't work it now (a recorded call-out, no longer on
    the team, no longer available) are replaced, and nothing else moves.
    The draft builds on the live version, so publishing replaces it.
    """
    old = session.get(db.Schedule, schedule_id)
    if old is None or old.restaurant_id != restaurant_id:
        raise LookupError("That version no longer exists. Reload the page.")
    if old.status == "published":
        raise ConflictError("That version is already live.")

    inputs = load_week(session, restaurant_id, old.period_start, old.period_end)
    published = current_published(session, restaurant_id, old.period_start)
    excluded = exclusions_for_callouts(
        week_callouts(session, inputs), inputs.shifts, inputs.timezone
    )
    locked, excluded = solver_locks(inputs.locked, inputs.kept_off, excluded)
    result = engine.repair(
        employees=inputs.employees,
        shifts=inputs.shifts,
        policy=inputs.policy,
        original_schedule=full_original_schedule(session, old.id, inputs),
        outside_assignments=inputs.outside_assignments,
        locked_assignments=locked,
        excluded_assignments=excluded,
        scheduling_timezone=inputs.timezone,
        deterministic=deterministic,
    )
    if result.assignments is None:
        return DraftOutcome(result=result, schedule=None)

    def people(assignments) -> set[tuple[int, str, int]]:
        return {
            (shift_id, role, employee_id)
            for shift_id, roles in assignments.items()
            for role, employee_ids in roles.items()
            for employee_id in employee_ids
        }

    if published is not None and people(result.assignments) == people(
        schedule_assignments(session, published.id)
    ):
        raise ConflictError(
            f"Nothing to bring back: the people in version {old.revision_number} "
            "who aren't in the live one can't work those shifts now."
        )
    draft = save_revision(session, inputs, result, based_on=published)
    # Kept as a number, so History can still say it after the old version is deleted.
    draft.schedule_metrics = {**draft.schedule_metrics, "restored_from": old.revision_number}
    session.flush()
    return DraftOutcome(result=result, schedule=draft)
