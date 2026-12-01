"""A manager's own rules: saving them, turning them into engine rules for a
week, and finding upcoming shifts that already break one.

Like the other services, these never commit.
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from db import models as db
from optimizer.custom_rules import clashes
from optimizer.models import RULE_KINDS, CustomRule, DateTimeShift
from services.loading import load_restaurant

LIMITS = {  # (lowest, highest) for each kind's number
    "max_shifts": (0, 21),
    "max_consecutive_days": (1, 13),
    "max_days_per_week": (0, 7),
}


@dataclass(frozen=True)
class RuleSpec:
    """What a manager chose; employee_id None means everyone."""

    kind: str
    employee_id: int | None = None
    other_employee_id: int | None = None
    label: str | None = None
    limit: int | None = None
    enabled: bool = True


@dataclass(frozen=True)
class RuleView:
    rule: db.CustomRule
    text: str  # the rule as a sentence
    paused_because: str | None  # e.g. "Omar has left", so it does nothing now


# Saving


def list_rules(session: Session, restaurant_id: int) -> list[RuleView]:
    load_restaurant(session, restaurant_id)
    rows = session.scalars(
        select(db.CustomRule)
        .where(db.CustomRule.restaurant_id == restaurant_id)
        .order_by(db.CustomRule.id)
    ).all()
    staff = _staff(session, restaurant_id)
    return [_view(row, staff) for row in rows]


def create_rule(session: Session, restaurant_id: int, spec: RuleSpec) -> RuleView:
    load_restaurant(session, restaurant_id)
    _check(session, restaurant_id, spec)
    row = db.CustomRule(restaurant_id=restaurant_id, **_columns(spec))
    session.add(row)
    session.flush()
    return _view(row, _staff(session, restaurant_id))


def update_rule(session: Session, restaurant_id: int, rule_id: int, spec: RuleSpec) -> RuleView:
    row = _row(session, restaurant_id, rule_id)
    _check(session, restaurant_id, spec)
    for column, value in _columns(spec).items():
        setattr(row, column, value)
    session.flush()
    return _view(row, _staff(session, restaurant_id))


def delete_rule(session: Session, restaurant_id: int, rule_id: int) -> None:
    session.delete(_row(session, restaurant_id, rule_id))
    session.flush()


def _row(session: Session, restaurant_id: int, rule_id: int) -> db.CustomRule:
    load_restaurant(session, restaurant_id)
    row = session.get(db.CustomRule, rule_id)
    if row is None or row.restaurant_id != restaurant_id:
        raise LookupError("That rule no longer exists. Reload the page.")
    return row


def _columns(spec: RuleSpec) -> dict:
    return {
        "kind": spec.kind,
        "employee_id": spec.employee_id,
        "other_employee_id": spec.other_employee_id if spec.kind == "never_together" else None,
        "label": " ".join(spec.label.split()) if spec.kind == "max_shifts" and spec.label else None,
        "limit": None if spec.kind == "never_together" else spec.limit,
        "enabled": spec.enabled,
    }


def _check(session: Session, restaurant_id: int, spec: RuleSpec) -> None:
    if spec.kind not in RULE_KINDS:
        raise ValueError("Choose a kind of rule.")
    staff = _staff(session, restaurant_id)
    for employee_id in (spec.employee_id, spec.other_employee_id):
        if employee_id is not None and employee_id not in staff:
            raise ValueError("Choose people from your Team.")
    if spec.kind == "never_together":
        if spec.employee_id is None or spec.other_employee_id is None:
            raise ValueError("Choose two people.")
        if spec.employee_id == spec.other_employee_id:
            raise ValueError("Choose two different people.")
        return
    low, high = LIMITS[spec.kind]
    if spec.limit is None or not low <= spec.limit <= high:
        raise ValueError(f"The number must be {low} to {high}.")
    if spec.kind == "max_shifts" and not (spec.label and spec.label.strip()):
        raise ValueError("Choose which shifts, like Late.")


def _staff(session: Session, restaurant_id: int) -> dict[int, db.Employee]:
    return {
        e.id: e
        for e in session.scalars(
            select(db.Employee).where(db.Employee.restaurant_id == restaurant_id)
        )
    }


def _view(row: db.CustomRule, staff: dict[int, db.Employee]) -> RuleView:
    left = [
        staff[e].display_name
        for e in (row.employee_id, row.other_employee_id)
        if e is not None and e in staff and staff[e].status != "active"
    ]
    return RuleView(
        rule=row,
        text=sentence(row, {e: m.display_name for e, m in staff.items()}),
        paused_because=f"{' and '.join(left)} {'has' if len(left) == 1 else 'have'} left"
        if left else None,
    )


def sentence(row: db.CustomRule, names: dict[int, str]) -> str:
    who = names.get(row.employee_id, "?") if row.employee_id is not None else "Everyone"
    if row.kind == "never_together":
        other = names.get(row.other_employee_id, "?")
        return f"Never put {who} and {other} on the same shift"
    n = row.limit
    if row.kind == "max_shifts":
        return f"{who} works at most {n} {row.label} shift{'' if n == 1 else 's'} a week"
    if row.kind == "max_days_per_week":
        return f"{who} works at most {n} day{'' if n == 1 else 's'} a week"
    return f"{who} works at most {n} day{'' if n == 1 else 's'} in a row"


# For the engine


def engine_rules(
    session: Session,
    restaurant_id: int,
    shifts: list[DateTimeShift],
    active_ids: set[int],
) -> tuple[CustomRule, ...]:
    """The restaurant's switched-on rules for these shifts.

    A rule about someone who has left does nothing; "Late shifts" become the
    ids of this week's shifts labelled Late (case doesn't matter).
    """
    rows = session.scalars(
        select(db.CustomRule)
        .where(db.CustomRule.restaurant_id == restaurant_id, db.CustomRule.enabled.is_(True))
        .order_by(db.CustomRule.id)
    ).all()
    if not rows:
        return ()
    names = dict(session.execute(
        select(db.Employee.id, db.Employee.display_name)
        .where(db.Employee.restaurant_id == restaurant_id)
    ).all())
    labels = dict(session.execute(
        select(db.Shift.id, db.Shift.label).where(db.Shift.id.in_([s.id for s in shifts]))
    ).all()) if shifts else {}

    rules = []
    for row in rows:
        people = [e for e in (row.employee_id, row.other_employee_id) if e is not None]
        if any(e not in active_ids for e in people):
            continue
        rules.append(CustomRule(
            kind=row.kind,
            employee_ids=frozenset(people) if people else None,
            limit=row.limit or 0,
            shift_ids=frozenset(
                shift_id for shift_id, label in labels.items()
                if label and row.label and label.strip().lower() == row.label.strip().lower()
            ),
            description=sentence(row, names),
        ))
    return tuple(rules)


def days_to_look_back(session: Session, restaurant_id: int) -> int:
    """How far before a week "days in a row" needs to see published work."""
    limits = session.scalars(
        select(db.CustomRule.limit).where(
            db.CustomRule.restaurant_id == restaurant_id,
            db.CustomRule.enabled.is_(True),
            db.CustomRule.kind == "max_consecutive_days",
        )
    ).all()
    return max((n or 0 for n in limits), default=0)


# Upcoming shifts that already break a rule


@dataclass(frozen=True)
class UpcomingClash:
    week_start: date
    shift_id: int
    shift_text: str  # "Tue 1 Dec, Dinner"
    message: str
    status: str  # the schedule's: published or draft


def upcoming_clashes(
    session: Session, restaurant_id: int, rule_id: int, now: datetime | None = None
) -> list[UpcomingClash]:
    """Shifts from this week on that already break this rule, in each week's
    published schedule, or its newest draft if nothing is published yet.

    The demo's week is fixed in the past, so a demo checks all of its weeks.
    """
    from services.loading import load_week  # loading imports this module
    from services.scheduling import schedule_assignments
    from services.weeks import week_bounds

    row = _row(session, restaurant_id, rule_id)
    if not row.enabled:
        return []
    restaurant = load_restaurant(session, restaurant_id)
    zone = ZoneInfo(restaurant.timezone)
    today = (now or datetime.now(zone)).astimezone(zone).date()
    this_week, _ = week_bounds(today - timedelta(days=today.weekday()), zone)

    schedules = session.scalars(
        select(db.Schedule)
        .where(
            db.Schedule.restaurant_id == restaurant_id,
            db.Schedule.period_start >= (datetime.min.replace(tzinfo=zone)
                                         if restaurant.is_demo else this_week),
            db.Schedule.status.in_(("published", "draft")),
        )
        .order_by(db.Schedule.period_start, db.Schedule.revision_number.desc())
    ).all()
    chosen: dict[datetime, db.Schedule] = {}
    for schedule in schedules:  # published wins, else the newest draft
        kept = chosen.get(schedule.period_start)
        if kept is None or (schedule.status == "published" and kept.status != "published"):
            chosen[schedule.period_start] = schedule

    found = []
    for period_start, schedule in sorted(chosen.items()):
        inputs = load_week(session, restaurant_id, period_start, schedule.period_end)
        mine = tuple(r for r in inputs.policy.custom_rules if r.description == sentence(
            row, {e.id: e.name for e in inputs.employees}
        ))
        assignments = schedule_assignments(session, schedule.id)
        full = {s.id: assignments.get(s.id, {}) for s in inputs.shifts}
        by_id = {s.id: s for s in inputs.shifts}
        labels = dict(session.execute(
            select(db.Shift.id, db.Shift.label).where(db.Shift.id.in_(list(by_id)))
        ).all()) if by_id else {}
        for clash in clashes(inputs.employees, inputs.shifts, full, mine, zone,
                             inputs.outside_assignments):
            shift = by_id[clash.shift_id]
            local = shift.starts_at.astimezone(zone)
            ends = shift.ends_at.astimezone(zone)
            label = labels.get(clash.shift_id) or f"{local:%H:%M}–{ends:%H:%M}"
            found.append(UpcomingClash(
                week_start=period_start.astimezone(zone).date(),
                shift_id=clash.shift_id,
                shift_text=f"{local:%a} {local.day} {local:%b}, {label}",
                message=clash.message,
                status=schedule.status,
            ))
    return found
