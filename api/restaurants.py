"""Endpoints that work with a restaurant's stored data.

The flagship flow: generate a draft → publish it → record a call-out →
repair the week → publish the repair. Error codes are listed in api/errors.py.
"""

from datetime import date
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.convert import schedule_changes
from api.auth import Access, get_access, require_restaurant_access
from api.deps import get_session
from api.errors import service_errors
from api.schemas import ApiModel, ShortageOut
from api.stored_schemas import (
    BlockerOut,
    CalloutOut,
    CalloutRiskOut,
    DraftRequest,
    CandidateOut,
    DraftResponse,
    ExplanationOut,
    GapOut,
    LockIn,
    LockOut,
    OptionsOut,
    OptionsRequest,
    PersonHoursOut,
    PersonOut,
    PublishRequest,
    RepairOptionOut,
    RepairRequest,
    RestaurantIn,
    RestaurantOut,
    RiskReportOut,
    ScheduleDetail,
    ScheduleSummary,
    StoredAssignmentOut,
    StoredCalloutIn,
    WeekHoursOut,
)
from db import models as db
from services.loading import load_restaurant
from optimizer.explain import REASON_ORDER
from services.explanations import CalloutExplanation, explain_recorded_callouts
from services.feasibility import Blocker, week_blockers
from services.locks import add_lock, remove_lock, week_locks
from services.options import repair_options
from services.pictures import version
from services.restaurants import create_demo, create_restaurant
from services.risk import callout_risk
from services.scheduling import (
    DraftOutcome,
    cancel_absence,
    current_published,
    fill_draft,
    generate_draft,
    publish_schedule,
    record_absence,
    repair_published,
    restore_version,
)
from services.history import delete_old_versions, delete_version
from services.week_hours import week_hours
from services.weeks import week_bounds

router = APIRouter(
    prefix="/restaurants",
    tags=["restaurants"],
    dependencies=[Depends(require_restaurant_access)],  # members only
)


# Building responses

def _summary_fields(schedule: db.Schedule) -> dict:
    return {
        "id": schedule.id,
        "revision_number": schedule.revision_number,
        "status": schedule.status,
        "row_version": schedule.row_version,
        "based_on_id": schedule.based_on_id,
        "period_start": schedule.period_start,
        "period_end": schedule.period_end,
        "solver_status": schedule.solver_status,
        "fully_covered": schedule.fully_covered,
        "shortages": [ShortageOut(**shortage) for shortage in schedule.shortages],
        "assignment_changes": schedule.assignment_changes,
        "created_at": schedule.created_at,
        "published_at": schedule.published_at,
        "restored_from": (schedule.schedule_metrics or {}).get("restored_from"),
    }


def _assignments(session: Session, schedule_id: int) -> list[tuple[int, str, int, str]]:
    return session.execute(
        select(db.Assignment.shift_id, db.Skill.name, db.Employee.id, db.Employee.display_name)
        .join(db.Skill, db.Skill.id == db.Assignment.skill_id)
        .join(db.Employee, db.Employee.id == db.Assignment.employee_id)
        .where(db.Assignment.schedule_id == schedule_id)
        .order_by(db.Assignment.shift_id, db.Skill.name, db.Employee.id)
    ).all()


def _as_engine_format(rows) -> dict[int, dict[str, list[int]]]:
    schedule: dict[int, dict[str, list[int]]] = {}
    for shift_id, role, employee_id, _ in rows:
        schedule.setdefault(shift_id, {}).setdefault(role, []).append(employee_id)
    return schedule


def _detail(session: Session, schedule: db.Schedule) -> ScheduleDetail:
    rows = _assignments(session, schedule.id)

    changes = None
    if schedule.based_on_id is not None:
        before = _as_engine_format(_assignments(session, schedule.based_on_id))
        changes = schedule_changes(before, _as_engine_format(rows))

    return ScheduleDetail(
        **_summary_fields(schedule),
        assignments=[
            StoredAssignmentOut(
                shift_id=shift_id, role=role, employee_id=employee_id, employee_name=name,
            )
            for shift_id, role, employee_id, name in rows
        ],
        changes=changes,
        objective_values=dict(schedule.objective_values),
        schedule_metrics=dict(schedule.schedule_metrics),
    )


def _draft_response(session: Session, outcome: DraftOutcome) -> DraftResponse:
    result = outcome.result
    return DraftResponse(
        status=result.status,
        conflicts=list(result.conflicts),
        stage_statuses=dict(result.stage_statuses or {}),
        schedule=_detail(session, outcome.schedule) if outcome.schedule else None,
    )


def _blockers_out(blockers: list[Blocker]) -> list[BlockerOut]:
    return [
        BlockerOut(shift_id=b.shift_id, role=b.role, needed=b.needed, available=b.available)
        for b in blockers
    ]


def _callout_out(absence: db.Absence) -> CalloutOut:
    return CalloutOut(
        id=absence.id,
        shift_id=absence.shift_id,
        employee_id=absence.employee_id,
        rest_of_day=absence.rest_of_day,
        note=absence.note,
        reported_at=absence.reported_at,
    )


def _employee_names(session: Session, restaurant_id: int) -> dict[int, str]:
    return dict(session.execute(
        select(db.Employee.id, db.Employee.display_name)
        .where(db.Employee.restaurant_id == restaurant_id)
    ).all())


def _explanation_out(explained: CalloutExplanation | None, names: dict[int, str]):
    if explained is None:
        return None

    def order(candidate):
        rank = REASON_ORDER.index(candidate.reason) if candidate.reason else -1
        return rank, candidate.name

    return ExplanationOut(
        summary=explained.summary,
        together_only=explained.explanation.together_only,
        gaps=[
            GapOut(
                shift_id=gap.shift_id,
                role=gap.role,
                called_out=[
                    PersonOut(employee_id=e, name=names.get(e, f"#{e}")) for e in gap.called_out
                ],
                candidates=[
                    CandidateOut(
                        employee_id=c.employee_id,
                        name=c.name,
                        reason=c.reason,
                        other_shift_id=c.other_shift_id,
                        other_role=c.other_role,
                        worked_hours=None if c.worked_minutes is None else c.worked_minutes / 60,
                        max_hours=c.max_hours,
                        rule=c.rule,
                    )
                    for c in sorted(gap.candidates, key=order)
                    if c.reason != "called_out"
                ],
            )
            for gap in explained.explanation.blocking
        ],
    )


# Lookups

def _restaurant_week(session: Session, restaurant_id: int, week_start: date):
    restaurant = load_restaurant(session, restaurant_id)
    return week_bounds(week_start, ZoneInfo(restaurant.timezone))


def _schedule(session: Session, restaurant_id: int, schedule_id: int) -> db.Schedule:
    """A schedule, but only if it belongs to this restaurant."""
    schedule = session.get(db.Schedule, schedule_id)
    if schedule is None or schedule.restaurant_id != restaurant_id:
        raise LookupError("That schedule no longer exists. Reload the page.")
    return schedule


# Restaurants and their weeks

def _restaurant_out(restaurant: db.Restaurant) -> RestaurantOut:
    return RestaurantOut(
        id=restaurant.id,
        name=restaurant.name,
        timezone=restaurant.timezone,
        is_demo=restaurant.is_demo,
        logo_version=version(restaurant.logo_updated_at),
    )


@router.get("", response_model=list[RestaurantOut])
def list_restaurants(
    session: Session = Depends(get_session), access: Access = Depends(get_access)
) -> list[RestaurantOut]:
    """Your restaurants (including your demo), oldest first."""
    query = select(db.Restaurant).order_by(db.Restaurant.id)
    if access.restaurant_ids is not None:
        query = query.where(db.Restaurant.id.in_(access.restaurant_ids))
    return [_restaurant_out(restaurant) for restaurant in session.scalars(query)]


@router.post("", response_model=RestaurantOut, status_code=status.HTTP_201_CREATED)
def add_restaurant(
    request: RestaurantIn,
    session: Session = Depends(get_session),
    access: Access = Depends(get_access),
) -> RestaurantOut:
    """Start an empty restaurant: its name, timezone and roles. Staff and shifts come next."""
    with service_errors():
        restaurant = create_restaurant(
            session, request.name, request.timezone, request.roles, owner_id=access.user_id
        )
        session.commit()
        return _restaurant_out(restaurant)


@router.post("/demo", response_model=RestaurantOut)
def open_demo_restaurant(
    reset: bool = False,
    session: Session = Depends(get_session),
    access: Access = Depends(get_access),
) -> RestaurantOut:
    """Your demo bistro: 25 staff and a week of shifts (week of 23 Nov 2026), to try things out.

    Each account has its own demo. This returns it, making it the first time;
    reset=true starts a fresh copy (older copies are kept but no longer used).
    """
    with service_errors():
        restaurant = create_demo(session, reset=reset, owner_id=access.user_id)
        session.commit()
        return _restaurant_out(restaurant)


@router.get("/{restaurant_id}", response_model=RestaurantOut)
def get_restaurant(
    restaurant_id: int,
    session: Session = Depends(get_session),
) -> RestaurantOut:
    with service_errors():
        return _restaurant_out(load_restaurant(session, restaurant_id))


# Schedules

@router.post("/{restaurant_id}/weeks/{week_start}/drafts", response_model=DraftResponse)
def create_draft(
    restaurant_id: int,
    week_start: date,
    request: DraftRequest = DraftRequest(),
    session: Session = Depends(get_session),
) -> DraftResponse:
    """Generate a new draft for a week (Monday) from the stored data.

    An impossible week is not an error: it returns 200 with status
    INFEASIBLE and `schedule: null`, and nothing is saved.
    """
    with service_errors():
        outcome = generate_draft(session, restaurant_id, week_start, request.deterministic)
        response = _draft_response(session, outcome)
        if outcome.schedule is None:
            response.blockers = _blockers_out(
                week_blockers(session, restaurant_id, week_start, include_callouts=False)
            )
    session.commit()
    return response


@router.post("/{restaurant_id}/schedules/{schedule_id}/fill", response_model=DraftResponse)
def fill_empty_seats(
    restaurant_id: int,
    schedule_id: int,
    request: DraftRequest = DraftRequest(),
    session: Session = Depends(get_session),
) -> DraftResponse:
    """Fill a draft's empty seats, keeping everyone already in it where they are.

    For drafts made from an uploaded schedule. Saved as a new draft; seats no
    one can take stay empty (listed in shortages).
    """
    with service_errors():
        outcome = fill_draft(session, restaurant_id, schedule_id, request.deterministic)
        response = _draft_response(session, outcome)
    session.commit()
    return response


@router.get("/{restaurant_id}/weeks/{week_start}/hours", response_model=WeekHoursOut)
def get_week_hours(
    restaurant_id: int, week_start: date, session: Session = Depends(get_session)
) -> WeekHoursOut:
    """Hours each person works this week: published schedule, else the newest draft."""
    with service_errors():
        found = week_hours(session, restaurant_id, week_start)
    return WeekHoursOut(
        source=found.source,
        hours=[PersonHoursOut(employee_id=e, hours=h) for e, h in sorted(found.hours.items())],
    )


@router.get("/{restaurant_id}/weeks/{week_start}/schedules", response_model=list[ScheduleSummary])
def list_schedules(
    restaurant_id: int,
    week_start: date,
    session: Session = Depends(get_session),
) -> list[ScheduleSummary]:
    """Every revision of a week, newest first."""
    with service_errors():
        period_start, _ = _restaurant_week(session, restaurant_id, week_start)

    schedules = session.scalars(
        select(db.Schedule)
        .where(
            db.Schedule.restaurant_id == restaurant_id,
            db.Schedule.period_start == period_start,
        )
        .order_by(db.Schedule.revision_number.desc())
    ).all()
    return [ScheduleSummary(**_summary_fields(schedule)) for schedule in schedules]


class DeletedOut(ApiModel):
    deleted: int


@router.delete("/{restaurant_id}/weeks/{week_start}/schedules", response_model=DeletedOut)
def delete_week_history(
    restaurant_id: int, week_start: date, session: Session = Depends(get_session)
) -> DeletedOut:
    """Delete every version of the week except the published one."""
    with service_errors():
        period_start, _ = _restaurant_week(session, restaurant_id, week_start)
        deleted = delete_old_versions(session, restaurant_id, period_start)
        session.commit()
    return DeletedOut(deleted=deleted)


@router.delete("/{restaurant_id}/schedules/{schedule_id}", response_model=DeletedOut)
def delete_schedule(
    restaurant_id: int, schedule_id: int, session: Session = Depends(get_session)
) -> DeletedOut:
    """Delete one version that isn't published (and any draft made from it)."""
    with service_errors():
        deleted = delete_version(session, restaurant_id, schedule_id)
        session.commit()
    return DeletedOut(deleted=deleted)


@router.get("/{restaurant_id}/weeks/{week_start}/published", response_model=ScheduleDetail)
def get_published(
    restaurant_id: int,
    week_start: date,
    session: Session = Depends(get_session),
) -> ScheduleDetail:
    """The week's live schedule. 404 if nothing is published yet."""
    with service_errors():
        period_start, _ = _restaurant_week(session, restaurant_id, week_start)
        published = current_published(session, restaurant_id, period_start)
        if published is None:
            raise LookupError("Nothing is published for that week yet.")
    return _detail(session, published)


@router.get("/{restaurant_id}/schedules/{schedule_id}", response_model=ScheduleDetail)
def get_schedule(
    restaurant_id: int,
    schedule_id: int,
    session: Session = Depends(get_session),
) -> ScheduleDetail:
    """One revision with its assignments and, for repairs, what changed."""
    with service_errors():
        schedule = _schedule(session, restaurant_id, schedule_id)
    return _detail(session, schedule)


@router.post("/{restaurant_id}/schedules/{schedule_id}/publish", response_model=ScheduleDetail)
def publish(
    restaurant_id: int,
    schedule_id: int,
    request: PublishRequest,
    session: Session = Depends(get_session),
) -> ScheduleDetail:
    """Publish a draft. The week's previous published revision is archived."""
    with service_errors():
        _schedule(session, restaurant_id, schedule_id)
        schedule = publish_schedule(
            session,
            schedule_id,
            request.expected_row_version,
            accept_shortages=request.accept_shortages,
        )
        session.commit()
    return _detail(session, schedule)


@router.post("/{restaurant_id}/schedules/{schedule_id}/restore", response_model=DraftResponse)
def restore(
    restaurant_id: int,
    schedule_id: int,
    request: DraftRequest = DraftRequest(),
    session: Session = Depends(get_session),
) -> DraftResponse:
    """Bring back an older version as a draft, changed only where it no longer fits.

    `schedule.changes` lists what differs from the live version. Nothing is
    live until the draft is published.
    """
    with service_errors():
        outcome = restore_version(session, restaurant_id, schedule_id, request.deterministic)
        response = _draft_response(session, outcome)
    session.commit()
    return response


# Call-outs and repairs

@router.post(
    "/{restaurant_id}/callouts", response_model=CalloutOut, status_code=status.HTTP_201_CREATED
)
def create_callout(
    restaurant_id: int,
    request: StoredCalloutIn,
    session: Session = Depends(get_session),
) -> CalloutOut:
    """Record that someone can't work a shift they're published on.

    This only records it. Call /weeks/{week_start}/repair to find cover.
    """
    with service_errors():
        absence = record_absence(
            session,
            restaurant_id,
            request.employee_id,
            request.shift_id,
            rest_of_day=request.rest_of_day,
            note=request.note,
        )
        session.commit()
    session.refresh(absence)  # load reported_at, set by the database
    return _callout_out(absence)


@router.get("/{restaurant_id}/weeks/{week_start}/callouts", response_model=list[CalloutOut])
def list_callouts(
    restaurant_id: int,
    week_start: date,
    session: Session = Depends(get_session),
) -> list[CalloutOut]:
    """Call-outs for shifts starting in the week, oldest first."""
    with service_errors():
        period_start, period_end = _restaurant_week(session, restaurant_id, week_start)

    absences = session.scalars(
        select(db.Absence)
        .join(db.Shift, db.Shift.id == db.Absence.shift_id)
        .where(
            db.Absence.restaurant_id == restaurant_id,
            db.Shift.starts_at >= period_start,
            db.Shift.starts_at < period_end,
        )
        .order_by(db.Absence.id)
    ).all()
    return [_callout_out(absence) for absence in absences]


@router.delete(
    "/{restaurant_id}/callouts/{callout_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_callout(
    restaurant_id: int,
    callout_id: int,
    session: Session = Depends(get_session),
) -> None:
    """Cancel a recorded call-out. Repairs from now on ignore it."""
    with service_errors():
        cancel_absence(session, restaurant_id, callout_id)
        session.commit()


# Locks: the manager puts someone on a shift, or keeps them off it


@router.get("/{restaurant_id}/weeks/{week_start}/locks", response_model=list[LockOut])
def list_locks(
    restaurant_id: int,
    week_start: date,
    session: Session = Depends(get_session),
) -> list[LockOut]:
    """Locks on the week's shifts, earliest shift first."""
    with service_errors():
        return [LockOut(**vars(view)) for view in week_locks(session, restaurant_id, week_start)]


@router.post(
    "/{restaurant_id}/locks", response_model=LockOut, status_code=status.HTTP_201_CREATED
)
def create_lock(
    restaurant_id: int,
    request: LockIn,
    session: Session = Depends(get_session),
) -> LockOut:
    """Lock someone on a shift (in a role) or off it, replacing their old lock there.

    Refused (409) with a reason when it plainly can't work: not available, too many
    people locked on, or a clash with their other locked shifts. Update the
    schedule to apply it.
    """
    with service_errors():
        view = add_lock(
            session, restaurant_id, request.shift_id, request.employee_id, request.kind, request.role
        )
        session.commit()
    return LockOut(**vars(view))


@router.delete("/{restaurant_id}/locks/{lock_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_lock(
    restaurant_id: int,
    lock_id: int,
    session: Session = Depends(get_session),
) -> None:
    """Remove a lock. The schedule changes only at the next update."""
    with service_errors():
        remove_lock(session, restaurant_id, lock_id)
        session.commit()


@router.post(
    "/{restaurant_id}/weeks/{week_start}/repair-options", response_model=OptionsOut
)
def get_repair_options(
    restaurant_id: int,
    week_start: date,
    request: OptionsRequest,
    session: Session = Depends(get_session),
) -> OptionsOut:
    """Up to 3 ways to cover a recorded call-out, best first. Nothing is saved.

    Ranked by positions short, then changes, then fairness, then how much
    room the cover has under their max hours. To use one, call /repair with
    its `cover` and `deterministic: true`.
    """
    with service_errors():
        report = repair_options(
            session, restaurant_id, week_start, request.shift_id, request.employee_id
        )
        period_start, _ = _restaurant_week(session, restaurant_id, week_start)
        published = current_published(session, restaurant_id, period_start)

    names = _employee_names(session, restaurant_id)
    published_missing = sum(s["missing"] for s in published.shortages)
    published_fairness = (published.schedule_metrics or {}).get("target_deviation_min", 0)
    before = _as_engine_format(_assignments(session, published.id))

    def option_out(option) -> RepairOptionOut:
        result = option.result
        return RepairOptionOut(
            cover=(
                PersonOut(employee_id=option.cover.employee_id,
                          name=names.get(option.cover.employee_id, "?"))
                if option.cover else None
            ),
            extra_missing=max(0, option.missing - published_missing),
            changes=option.changes,
            fairness_change_hours=(option.fairness_minutes - published_fairness) / 60,
            cover_week_hours=None if option.cover_minutes is None else option.cover_minutes / 60,
            cover_max_hours=option.cover_max_hours,
            cover_same_day_shift_ids=list(option.cover_same_day),
            change_list=schedule_changes(before, result.assignments),
            assignments=[
                StoredAssignmentOut(
                    shift_id=shift_id, role=role, employee_id=employee_id,
                    employee_name=names.get(employee_id, f"#{employee_id}"),
                )
                for shift_id, roles in sorted(result.assignments.items())
                for role, ids in sorted(roles.items())
                for employee_id in sorted(ids)
            ],
            shortages=[
                ShortageOut(shift_id=s.shift_id, role=s.role, missing=s.missing)
                for s in result.shortages
            ],
        )

    return OptionsOut(
        shift_id=report.shift_id,
        role=report.role,
        options=[option_out(option) for option in report.options],
        why=_explanation_out(report.why, names),
    )


@router.post("/{restaurant_id}/weeks/{week_start}/repair", response_model=DraftResponse)
def repair_week(
    restaurant_id: int,
    week_start: date,
    request: RepairRequest = RepairRequest(),
    session: Session = Depends(get_session),
) -> DraftResponse:
    """Repair the published week around every recorded call-out.

    The repair is saved as a draft; `schedule.changes` lists what moved.
    The published schedule stays live until the repair is published.
    Pass `cover` (from /repair-options) to save that option.
    """
    cover = request.cover
    with service_errors():
        outcome = repair_published(
            session, restaurant_id, week_start, request.deterministic,
            cover=(cover.shift_id, cover.role, cover.employee_id) if cover else None,
        )
        response = _draft_response(session, outcome)
        if outcome.schedule is None:
            response.explanation = _explanation_out(
                explain_recorded_callouts(session, restaurant_id, week_start),
                _employee_names(session, restaurant_id),
            )
            response.blockers = _blockers_out(week_blockers(session, restaurant_id, week_start))
    session.commit()
    return response


@router.get("/{restaurant_id}/weeks/{week_start}/risk", response_model=RiskReportOut)
def get_callout_risk(
    restaurant_id: int,
    week_start: date,
    session: Session = Depends(get_session),
) -> RiskReportOut:
    """What happens if each scheduled person calls out.

    Simulates a call-out for every assignment in the published week and runs
    a repair for each. Takes a few seconds; nothing is saved.
    """
    with service_errors():
        report = callout_risk(session, restaurant_id, week_start)

    names = _employee_names(session, restaurant_id)
    return RiskReportOut(
        schedule_id=report.schedule_id,
        week_fixable=report.week_fixable,
        blocker=_explanation_out(report.blocker, names),
        baseline_missing=report.baseline_missing,
        checked=len(report.risks),
        at_risk=len(report.at_risk),
        risks=[
            CalloutRiskOut(
                shift_id=risk.shift_id,
                employee_id=risk.employee_id,
                employee_name=names.get(risk.employee_id, f"#{risk.employee_id}"),
                role=risk.role,
                level=risk.level,
                extra_missing=risk.extra_missing,
                changes=risk.changes,
                why=_explanation_out(risk.why, names),
            )
            for risk in report.risks
        ],
    )
