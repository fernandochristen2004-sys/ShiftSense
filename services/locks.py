"""Manager locks: put someone on a shift, or keep them off it.

A lock belongs to one shift. Every draft, repair, restore, fill, cover option
and call-out risk check respects it: a "must work" person is placed in their
role and never moved; a "must not work" person is never placed there.
A call-out wins over a "must work" lock (someone who's sick isn't coming in).

Adding a lock checks the plain reasons it can't work (role, availability,
too many people locked, clashes with their other locked shifts) and says so
in words, so the manager hears it now and not at the next Update.
"""

from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from db import models as db
from optimizer.models import DateTimeShift, Employee
from optimizer.timeutils import (
    datetime_shifts_overlap,
    datetime_shifts_violate_rest_policy,
    employee_is_available,
    shift_duration_minutes,
)
from services.callouts import merge_exclusions
from services.errors import ConflictError
from services.weeks import week_bounds

KINDS = ("must_work", "must_not_work")

Locked = dict[int, dict[str, list[int]]]   # shift id -> role -> employee ids
KeptOff = dict[int, list[int]]             # shift id -> employee ids


@dataclass(frozen=True)
class LockView:
    id: int
    shift_id: int
    employee_id: int
    employee_name: str
    role: str | None   # must_work only
    kind: str


# Reading


def week_locks(session: Session, restaurant_id: int, week_start) -> list[LockView]:
    """Every lock on the week's active shifts, earliest shift first."""
    from services.loading import load_restaurant  # loading imports this module

    restaurant = load_restaurant(session, restaurant_id)
    from zoneinfo import ZoneInfo

    start, end = week_bounds(week_start, ZoneInfo(restaurant.timezone))
    rows = session.execute(
        select(db.Lock, db.Employee.display_name, db.Skill.name)
        .join(db.Shift, db.Shift.id == db.Lock.shift_id)
        .join(db.Employee, db.Employee.id == db.Lock.employee_id)
        .outerjoin(db.Skill, db.Skill.id == db.Lock.skill_id)
        .where(
            db.Lock.restaurant_id == restaurant_id,
            db.Shift.status == "active",
            db.Shift.starts_at >= start,
            db.Shift.starts_at < end,
        )
        .order_by(db.Shift.starts_at, db.Lock.id)
    ).all()
    return [_view(lock, name, role) for lock, name, role in rows]


def load_locks(
    session: Session, restaurant_id: int, shifts: list[DateTimeShift], employees: list[Employee]
) -> tuple[Locked, KeptOff]:
    """The locks the solver should use for these shifts and people.

    Locks that no longer make sense are left out quietly: the person left the
    team or lost the role, or the shift no longer needs that role. If a shift
    now needs fewer people than are locked on, the earliest locks are kept.
    """
    if not shifts:
        return {}, {}
    by_shift = {shift.id: shift for shift in shifts}
    by_employee = {employee.id: employee for employee in employees}
    rows = session.execute(
        select(db.Lock, db.Skill.name)
        .outerjoin(db.Skill, db.Skill.id == db.Lock.skill_id)
        .where(db.Lock.restaurant_id == restaurant_id, db.Lock.shift_id.in_(by_shift))
        .order_by(db.Lock.id)
    ).all()

    locked: Locked = {}
    kept_off: KeptOff = {}
    for lock, role in rows:
        employee = by_employee.get(lock.employee_id)
        if employee is None:
            continue
        shift = by_shift[lock.shift_id]
        if lock.kind == "must_not_work":
            kept_off.setdefault(shift.id, []).append(employee.id)
            continue
        needed = next((r.count for r in shift.requirements if r.skill == role), 0)
        people = locked.setdefault(shift.id, {}).setdefault(role, [])
        if role in employee.skills and len(people) < needed:
            people.append(employee.id)
    locked = {s: {r: ids for r, ids in roles.items() if ids} for s, roles in locked.items()}
    return {s: roles for s, roles in locked.items() if roles}, kept_off


def solver_locks(
    locked: Locked, kept_off: KeptOff, excluded: KeptOff | None = None, extra: Locked | None = None
) -> tuple[Locked | None, KeptOff | None]:
    """What to pass the engine as locked_assignments and excluded_assignments.

    `excluded` are call-outs (and simulated ones); `extra` is a lock a feature
    adds for one solve, like the cover person the manager picked. Anyone
    excluded from a shift is dropped from its locks: a call-out wins.
    """
    out_of = merge_exclusions(excluded, kept_off) or {}
    merged: Locked = {}
    for group in (locked, extra or {}):
        for shift_id, roles in group.items():
            for role, ids in roles.items():
                target = merged.setdefault(shift_id, {}).setdefault(role, [])
                target.extend(e for e in ids if e not in target and e not in out_of.get(shift_id, []))
    merged = {s: {r: ids for r, ids in roles.items() if ids} for s, roles in merged.items()}
    merged = {s: roles for s, roles in merged.items() if roles}
    return merged or None, out_of or None


# Changing


def add_lock(
    session: Session,
    restaurant_id: int,
    shift_id: int,
    employee_id: int,
    kind: str,
    role: str | None = None,
) -> LockView:
    """Lock someone on a shift (in a role) or off it. Replaces their old lock there."""
    from services.loading import load_week  # loading imports this module
    from services.scheduling import week_callouts

    if kind not in KINDS:
        raise ValueError("A lock is either must_work or must_not_work.")
    shift = session.get(db.Shift, shift_id)
    if shift is None or shift.restaurant_id != restaurant_id or shift.status != "active":
        raise LookupError("That shift no longer exists. Reload the page.")
    person = session.get(db.Employee, employee_id)
    if person is None or person.restaurant_id != restaurant_id or person.status != "active":
        raise LookupError("That person is no longer on the team. Reload the page.")
    name = person.display_name

    restaurant = session.get(db.Restaurant, restaurant_id)
    from zoneinfo import ZoneInfo

    tz = ZoneInfo(restaurant.timezone)
    local = shift.starts_at.astimezone(tz).date()
    start, end = week_bounds(local - timedelta(days=local.weekday()), tz)
    inputs = load_week(session, restaurant_id, start, end)
    engine_shift = next(s for s in inputs.shifts if s.id == shift.id)

    existing = session.scalar(
        select(db.Lock).where(db.Lock.shift_id == shift.id, db.Lock.employee_id == employee_id)
    )

    skill_id = None
    if kind == "must_work":
        role = (role or "").strip()
        need = next((r for r in engine_shift.requirements if r.skill == role), None)
        if need is None:
            raise ValueError(f"This shift doesn't need a {role or 'role like that'}.")
        employee = next((e for e in inputs.employees if e.id == employee_id), None)
        if employee is None or role not in employee.skills:
            raise ValueError(f"{name} doesn't work as {role}. Add the role on the Team page first.")
        others = [
            e for e in inputs.locked.get(shift.id, {}).get(role, []) if e != employee_id
        ]
        if len(others) >= need.count:
            names = session.scalars(
                select(db.Employee.display_name).where(db.Employee.id.in_(others)).order_by(db.Employee.display_name)
            ).all()
            who = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
            raise ConflictError(
                f"This shift needs {need.count} {role}{'' if need.count == 1 else 's'}, "
                f"and {who} {'is' if len(names) == 1 else 'are'} already locked on. Remove one first."
            )
        called_out = any(
            e == employee_id and s.id == shift.id for e, s, _ in week_callouts(session, inputs)
        )
        if called_out:
            raise ConflictError(f"{name} called out of this shift. Cancel the call-out first.")
        if not employee_is_available(employee, engine_shift, inputs.timezone):
            raise ConflictError(f"{name} isn't available then. Change their days off on the Team page first.")
        _check_their_week(inputs, employee, engine_shift, name, _names(session, inputs))
        skill_id = inputs.skill_ids[role]
    else:
        role = None

    if existing is None:
        existing = db.Lock(restaurant_id=restaurant_id, shift_id=shift.id, employee_id=employee_id)
        session.add(existing)
    existing.kind = kind
    existing.skill_id = skill_id
    session.flush()
    return _view(existing, name, role)


def remove_lock(session: Session, restaurant_id: int, lock_id: int) -> None:
    lock = session.get(db.Lock, lock_id)
    if lock is None or lock.restaurant_id != restaurant_id:
        raise LookupError("That lock no longer exists. Reload the page.")
    session.delete(lock)
    session.flush()


def remove_shift_locks(session: Session, shift_id: int) -> None:
    """A removed shift takes its locks along; they are instructions, not history."""
    session.execute(delete(db.Lock).where(db.Lock.shift_id == shift_id))


# Helpers


def _check_their_week(inputs, employee: Employee, shift: DateTimeShift, name: str, labels) -> None:
    """Clashes between this shift and the person's other locked shifts that week."""
    policy = inputs.policy
    theirs = [
        s for s in inputs.shifts
        if s.id != shift.id
        and any(employee.id in ids for ids in inputs.locked.get(s.id, {}).values())
    ]
    for other in theirs:
        if datetime_shifts_overlap(shift, other):
            raise ConflictError(f"{name} is already locked on {labels[other.id]}, which overlaps this shift.")
        if policy.enforce_minimum_rest and datetime_shifts_violate_rest_policy(
            shift, other, policy.minimum_rest_hours * 60, policy.allow_split_shifts,
            policy.split_shift_min_break_minutes, policy.max_split_span_minutes,
        ):
            raise ConflictError(
                f"{name} wouldn't get {policy.minimum_rest_hours} hours' rest between this "
                f"and {labels[other.id]}, where they're locked on."
            )
    minutes = sum(shift_duration_minutes(s) for s in [shift, *theirs])
    if minutes > employee.max_hours * 60:
        hours = round(minutes / 60, 1)
        raise ConflictError(
            f"Locked shifts would give {name} {hours:g} h this week, over their {employee.max_hours} h max."
        )


def _names(session: Session, inputs) -> dict[int, str]:
    """Shift id -> "Fri 27 lunch", in the restaurant's time."""
    labels = dict(session.execute(
        select(db.Shift.id, db.Shift.label).where(db.Shift.id.in_([s.id for s in inputs.shifts]))
    ).all())
    names = {}
    for shift in inputs.shifts:
        local = shift.starts_at.astimezone(inputs.timezone)
        hour = local.hour
        slot = "breakfast" if hour < 11 else "lunch" if hour < 15 else "dinner" if hour < 22 else "late close"
        names[shift.id] = f"{local:%a} {local.day} {labels.get(shift.id) or slot}"
    return names


def _view(lock: db.Lock, name: str, role: str | None) -> LockView:
    return LockView(
        id=lock.id, shift_id=lock.shift_id, employee_id=lock.employee_id,
        employee_name=name, role=role, kind=lock.kind,
    )
