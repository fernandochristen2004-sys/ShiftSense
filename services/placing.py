"""Putting named people into a week's shifts, as an uploaded schedule had them.

A photo of a paper schedule says who works when ("Mon lunch, cook: Priya,
Ravi"). place_people follows it as closely as the restaurant's rules allow:
each person goes into their seat unless that would break a rule, in which case
the seat stays empty and the reason is given in plain words ("Sara would go
over her 40 hours"). The result is saved as a draft, which the manager checks,
fills (services.scheduling.fill_draft) and publishes as usual.

The checks are the engine's own (skills, availability, overlaps, rest, max
hours, shifts in other weeks), and the finished draft is validated by the
engine's independent validator before it's saved, so a draft made from a photo
is held to the same rules as one made by the solver.

People are placed in the order the week runs (earliest shift first), and
within a shift in the order the names were written, so when the paper breaks a
rule it's the later shift that stays empty, as a manager reading it would expect.
"""

from dataclasses import dataclass
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from db import models as db
from optimizer.custom_rules import seat_breaks
from optimizer.models import DateTimeShift, Employee, ScheduleResult, StaffingShortage
from optimizer.timeutils import (
    datetime_shifts_overlap,
    datetime_shifts_violate_rest_policy,
    employee_is_available,
    shift_duration_minutes,
)
from optimizer.validator import validate_schedule
from services.loading import WeekInputs, load_restaurant, load_week
from services.scheduling import EngineValidationError, save_revision
from services.week_plans import week_shifts
from services.weeks import week_bounds

Schedule = dict[int, dict[str, list[int]]]


@dataclass(frozen=True)
class Wanted:
    """The people a schedule names for one role in one shift."""

    shift_id: int
    role: str
    names: tuple[str, ...]


@dataclass(frozen=True)
class Unplaced:
    """Someone who couldn't go into their seat, and why."""

    shift_id: int
    role: str
    name: str
    reason: str


@dataclass(frozen=True)
class Placement:
    schedule: db.Schedule | None  # the saved draft, if one could be saved
    placed: int
    unplaced: list[Unplaced]
    not_saved: str | None = None  # why no draft was saved, when people were named


def place_people(
    session: Session, restaurant_id: int, week_start: date, wanted: list[Wanted]
) -> Placement:
    """Place the named people, save the result as a draft, and say who couldn't be placed."""
    if not any(w.names for w in wanted):
        return Placement(None, 0, [])

    restaurant = load_restaurant(session, restaurant_id)
    period_start, period_end = week_bounds(week_start, ZoneInfo(restaurant.timezone))
    inputs = load_week(session, restaurant_id, period_start, period_end)
    labels = {shift.id: shift.label for shift in week_shifts(session, restaurant_id, week_start)}
    checker = _Checker(inputs, labels)

    schedule: Schedule = {
        shift.id: {requirement.skill: [] for requirement in shift.requirements}
        for shift in inputs.shifts
    }
    unplaced: list[Unplaced] = []
    placed = 0

    by_start = sorted(
        (w for w in wanted if w.shift_id in checker.shift_by_id),
        key=lambda w: (checker.shift_by_id[w.shift_id].starts_at, w.shift_id),
    )
    for want in by_start:
        shift = checker.shift_by_id[want.shift_id]
        for name in want.names:
            employee, reason = checker.find(name)
            if employee is not None:
                reason = checker.why_not(schedule, employee, shift, want.role)
            if reason is None:
                schedule[shift.id][want.role].append(employee.id)
                placed += 1
            else:
                unplaced.append(Unplaced(shift.id, want.role, name, reason))

    shortages = tuple(
        StaffingShortage(
            shift_id=shift.id, role=r.skill, missing=r.count - len(schedule[shift.id][r.skill])
        )
        for shift in inputs.shifts
        for r in shift.requirements
        if len(schedule[shift.id][r.skill]) < r.count
    )
    too_few = [
        (shift, r)
        for shift in inputs.shifts
        for r in shift.requirements
        if len(schedule[shift.id][r.skill]) < (
            r.effective_min_count if inputs.policy.allow_partial_coverage else r.count
        )
    ]
    if too_few:
        # This restaurant (or shift) doesn't allow that many empty seats, so the
        # week can't be saved half-filled. The shifts are in; the solver can staff them.
        return Placement(
            None,
            placed,
            unplaced,
            not_saved="Some shifts can't have empty seats, so the people from your file "
            "weren't saved. Click Create schedule to staff the week.",
        )

    errors = validate_schedule(
        employees=list(inputs.employees),
        shifts=list(inputs.shifts),
        schedule=schedule,
        policy=inputs.policy,
        scheduling_timezone=inputs.timezone,
        outside_assignments=inputs.outside_assignments,
    )
    if errors:
        # Only possible if the checks above and the validator ever disagree:
        # better to stop than to save a draft that breaks a rule.
        raise EngineValidationError("A placed schedule broke a rule: " + "; ".join(errors))

    result = ScheduleResult(
        status="FROM_UPLOAD",
        assignments=schedule,
        fully_covered=not shortages,
        shortages=shortages,
        objective_values={},
        schedule_metrics={},
    )
    return Placement(save_revision(session, inputs, result), placed, unplaced)


class _Checker:
    """The rules for one week, with a plain reason for each way a seat can be refused."""

    def __init__(self, inputs: WeekInputs, labels: dict[int, str | None]):
        self.inputs = inputs
        self.labels = labels
        self.employees = list(inputs.employees)
        self.shift_by_id = {shift.id: shift for shift in inputs.shifts}
        self.outside: dict[int, list[DateTimeShift]] = {}
        for fixed in inputs.outside_assignments:
            self.outside.setdefault(fixed.employee_id, []).append(fixed.shift)

    # Who is meant

    def find(self, written: str) -> tuple[Employee | None, str | None]:
        wanted = " ".join(written.lower().split())
        exact = [e for e in self.employees if e.name.lower() == wanted]
        if len(exact) == 1:
            return exact[0], None
        first = [e for e in self.employees if e.name.lower().split()[0] == wanted]
        if len(first) == 1:
            return first[0], None
        matches = exact or first
        if matches:
            names = " or ".join(e.name for e in matches[:3])
            return None, f'"{written}" could be {names}. Choose who on the schedule.'
        return None, f'"{written}" isn\'t on your staff list.'

    # Whether they can take this seat

    def why_not(
        self, schedule: Schedule, employee: Employee, shift: DateTimeShift, role: str
    ) -> str | None:
        name = employee.name
        seats = schedule[shift.id]
        if role not in seats:
            return f"This shift doesn't need a {role}."
        if role not in employee.skills:
            return f"{name} doesn't have the {role} role."
        if any(employee.id in ids for ids in seats.values()):
            return f"{name} is already on this shift."
        if len(seats[role]) >= self._count(shift, role):
            return f"Only {self._count(shift, role)} {role} needed here, so {name} wasn't added."
        if not employee_is_available(employee, shift, self.inputs.timezone):
            if not _has_hours(employee):
                return f"{name} hasn't said when they can work yet (Team page)."
            return f"{name} isn't available then."

        own = [
            self.shift_by_id[shift_id]
            for shift_id, roles in schedule.items()
            if any(employee.id in ids for ids in roles.values())
        ]
        for other in own + self.outside.get(employee.id, []):
            if datetime_shifts_overlap(other, shift):
                return f"{name} is already working {self._describe(other)} then."
        policy = self.inputs.policy
        if policy.enforce_minimum_rest:
            for other in own + self.outside.get(employee.id, []):
                if datetime_shifts_violate_rest_policy(
                    other,
                    shift,
                    policy.minimum_rest_hours * 60,
                    policy.allow_split_shifts,
                    policy.split_shift_min_break_minutes,
                    policy.max_split_span_minutes,
                ):
                    return (
                        f"{name} wouldn't get {policy.minimum_rest_hours} hours' rest "
                        f"between this and {self._describe(other)}."
                    )

        minutes = shift_duration_minutes(shift) + sum(shift_duration_minutes(s) for s in own)
        if minutes > employee.max_hours * 60:
            return f"{name} would go over {employee.max_hours} hours this week."

        working = {
            shift_id: {e for ids in roles.values() for e in ids}
            for shift_id, roles in schedule.items()
        }
        broken = seat_breaks(
            policy.custom_rules,
            employee.id,
            shift,
            working,
            self.shift_by_id,
            self.inputs.timezone,
            self.inputs.outside_assignments,
            names={e.id: e.name for e in self.employees},
        )
        if broken:
            return f"{name} wasn't placed: {broken}"
        return None

    def _count(self, shift: DateTimeShift, role: str) -> int:
        return next(r.count for r in shift.requirements if r.skill == role)

    def _describe(self, shift: DateTimeShift) -> str:
        local = shift.starts_at.astimezone(self.inputs.timezone)
        day = local.strftime("%a")
        if shift.id in self.shift_by_id:
            label = self.labels.get(shift.id)
            return f"{label} on {day}" if label else f"a shift on {day} at {local:%H:%M}"
        return f"a shift on {day} {local:%d %b} at {local:%H:%M}"  # another week


def _has_hours(employee: Employee) -> bool:
    return bool(
        employee.weekly_availability
        or employee.availability_exceptions
        or employee.datetime_availability
    )
