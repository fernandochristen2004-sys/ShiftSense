"""A manager's own rules (models.CustomRule): solver constraints, checking a
finished schedule, and checking one seat for the quick paths.

A day is the local date a shift starts on, in the scheduling timezone.
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta, tzinfo

from ortools.sat.python import cp_model

from optimizer.models import CustomRule, DateTimeShift, Employee, FixedAssignment


def shift_day(shift: DateTimeShift, scheduling_timezone: tzinfo) -> date:
    return shift.starts_at.astimezone(scheduling_timezone).date()


def _people(rule: CustomRule, employees: list[Employee]) -> list[int]:
    return [e.id for e in employees if rule.covers(e.id)]


def _outside_days(
    outside: tuple[FixedAssignment, ...], scheduling_timezone: tzinfo
) -> dict[int, set[date]]:
    days: dict[int, set[date]] = defaultdict(set)
    for fixed in outside:
        days[fixed.employee_id].add(shift_day(fixed.shift, scheduling_timezone))
    return days


# Solver


def add_constraints(
    model: cp_model.CpModel,
    assignments: dict[tuple[int, int], cp_model.IntVar],
    employees: list[Employee],
    shifts: list[DateTimeShift],
    rules: tuple[CustomRule, ...],
    scheduling_timezone: tzinfo,
    outside_assignments: tuple[FixedAssignment, ...] = (),
) -> None:
    """Add every rule as a hard constraint on the employee-works-shift booleans."""
    if not rules:
        return
    shifts_on: dict[date, list[DateTimeShift]] = defaultdict(list)
    for shift in shifts:
        shifts_on[shift_day(shift, scheduling_timezone)].append(shift)
    outside_days = _outside_days(outside_assignments, scheduling_timezone)
    works_on: dict[tuple[int, date], cp_model.IntVar] = {}

    def worked(employee_id: int, day: date):
        """1 if they work any shift that day (a variable this week, fixed outside it)."""
        if day in shifts_on:
            key = (employee_id, day)
            if key not in works_on:
                var = model.new_bool_var(f"employee_{employee_id}_works_{day}")
                day_shifts = [assignments[(employee_id, s.id)] for s in shifts_on[day]]
                for x in day_shifts:
                    model.add(var >= x)
                model.add(var <= sum(day_shifts))
                works_on[key] = var
            return works_on[key]
        return 1 if day in outside_days.get(employee_id, ()) else 0

    for rule in rules:
        if rule.kind == "never_together":
            first, second = sorted(rule.employee_ids or ())
            if not {first, second} <= {e.id for e in employees}:
                continue
            for shift in shifts:
                model.add(assignments[(first, shift.id)] + assignments[(second, shift.id)] <= 1)

        elif rule.kind == "max_shifts":
            counted = [s for s in shifts if s.id in rule.shift_ids]
            for employee_id in _people(rule, employees):
                model.add(sum(assignments[(employee_id, s.id)] for s in counted) <= rule.limit)

        elif rule.kind == "max_days_per_week":
            for employee_id in _people(rule, employees):
                model.add(sum(worked(employee_id, day) for day in shifts_on) <= rule.limit)

        elif rule.kind == "max_consecutive_days":
            if not shifts_on:
                continue
            first_day, last_day = min(shifts_on), max(shifts_on)
            span = rule.limit + 1  # any limit+1 days in a row may not all be worked
            for employee_id in _people(rule, employees):
                start = first_day - timedelta(days=rule.limit)
                while start <= last_day:
                    window = [start + timedelta(days=i) for i in range(span)]
                    if any(day in shifts_on for day in window):
                        model.add(sum(worked(employee_id, day) for day in window) <= rule.limit)
                    start += timedelta(days=1)


# Checking a schedule


@dataclass(frozen=True)
class Clash:
    """One way a schedule breaks a rule: who, in plain words, and a shift to show."""

    message: str
    shift_id: int
    employee_ids: tuple[int, ...]


def clashes(
    employees: list[Employee],
    shifts: list[DateTimeShift],
    schedule: dict[int, dict[str, list[int]]],
    rules: tuple[CustomRule, ...],
    scheduling_timezone: tzinfo,
    outside_assignments: tuple[FixedAssignment, ...] = (),
) -> list[Clash]:
    """Every way a finished schedule breaks the rules, earliest shift first."""
    if not rules:
        return []
    names = {e.id: e.name for e in employees}
    by_id = {s.id: s for s in shifts}
    on_shift: dict[int, set[int]] = {
        shift_id: {e for ids in roles.values() for e in ids}
        for shift_id, roles in schedule.items()
        if shift_id in by_id
    }
    ordered = sorted(on_shift, key=lambda sid: (by_id[sid].starts_at, sid))
    day_of = {sid: shift_day(by_id[sid], scheduling_timezone) for sid in on_shift}
    shifts_of: dict[int, list[int]] = defaultdict(list)  # in time order
    for shift_id in ordered:
        for employee_id in on_shift[shift_id]:
            shifts_of[employee_id].append(shift_id)
    outside_days = _outside_days(outside_assignments, scheduling_timezone)

    found: list[Clash] = []
    for rule in rules:
        text = rule.description or rule.kind
        if rule.kind == "never_together":
            pair = tuple(sorted(rule.employee_ids or ()))
            for shift_id in ordered:
                if set(pair) <= on_shift[shift_id]:
                    who = " and ".join(names.get(e, "?") for e in pair)
                    found.append(Clash(f'{who} are both on this shift: "{text}".', shift_id, pair))
            continue
        for employee_id in _people(rule, employees):
            name = names[employee_id]
            mine = shifts_of.get(employee_id, [])
            if rule.kind == "max_shifts":
                counted = [sid for sid in mine if sid in rule.shift_ids]
                if len(counted) > rule.limit:
                    found.append(Clash(
                        f'{name} has {len(counted)} of these shifts: "{text}".',
                        counted[rule.limit], (employee_id,),
                    ))
            elif rule.kind == "max_days_per_week":
                days = sorted({day_of[sid] for sid in mine})
                if len(days) > rule.limit:
                    first_extra = next(sid for sid in mine if day_of[sid] == days[rule.limit])
                    found.append(Clash(
                        f'{name} works {len(days)} days: "{text}".', first_extra, (employee_id,),
                    ))
            elif rule.kind == "max_consecutive_days":
                week_days = {day_of[sid] for sid in mine}
                all_days = week_days | outside_days.get(employee_id, set())
                for sid in mine:  # the first shift that makes the run too long
                    run = longest_run(
                        {d for d in all_days if d <= day_of[sid]}, {day_of[sid]}
                    )
                    if run > rule.limit:
                        total = longest_run(all_days, {day_of[sid]})
                        found.append(Clash(
                            f'{name} works {total} days in a row: "{text}".', sid, (employee_id,),
                        ))
                        break
    found.sort(key=lambda c: (by_id[c.shift_id].starts_at, c.shift_id))
    return found


def violations(
    employees: list[Employee],
    shifts: list[DateTimeShift],
    schedule: dict[int, dict[str, list[int]]],
    rules: tuple[CustomRule, ...],
    scheduling_timezone: tzinfo,
    outside_assignments: tuple[FixedAssignment, ...] = (),
) -> list[str]:
    """Every rule a finished schedule breaks, as validation messages."""
    return [
        f"Shift {clash.shift_id}: {clash.message}"
        for clash in clashes(
            employees, shifts, schedule, rules, scheduling_timezone, outside_assignments
        )
    ]


def longest_run(all_days: set[date], must_touch: set[date]) -> int:
    """The longest run of consecutive days that includes at least one of `must_touch`."""
    best = 0
    for day in must_touch:
        start = day
        while start - timedelta(days=1) in all_days:
            start -= timedelta(days=1)
        end = day
        while end + timedelta(days=1) in all_days:
            end += timedelta(days=1)
        best = max(best, (end - start).days + 1)
    return best


# One seat at a time (placing people from a file, quick checks)


def seat_breaks(
    rules: tuple[CustomRule, ...],
    employee_id: int,
    shift: DateTimeShift,
    working: dict[int, set[int]],
    shifts_by_id: dict[int, DateTimeShift],
    scheduling_timezone: tzinfo,
    outside_assignments: tuple[FixedAssignment, ...] = (),
    names: dict[int, str] | None = None,
) -> str | None:
    """Why putting this person on this shift would break one of the rules, or None.

    `working` maps each shift id to the people already on it.
    """
    found = breaking_rule(rules, employee_id, shift, working, shifts_by_id,
                          scheduling_timezone, outside_assignments, names)
    return found[1] if found else None


def breaking_rule(
    rules: tuple[CustomRule, ...],
    employee_id: int,
    shift: DateTimeShift,
    working: dict[int, set[int]],
    shifts_by_id: dict[int, DateTimeShift],
    scheduling_timezone: tzinfo,
    outside_assignments=(),
    names: dict[int, str] | None = None,
) -> tuple[CustomRule, str] | None:
    """The first rule this seat would break, with a plain reason, or None."""
    names = names or {}
    mine = {sid for sid, people in working.items() if employee_id in people and sid in shifts_by_id}
    day = shift_day(shift, scheduling_timezone)
    my_days = {shift_day(shifts_by_id[sid], scheduling_timezone) for sid in mine} | {day}
    outside = _outside_days(tuple(outside_assignments), scheduling_timezone).get(employee_id, set())

    for rule in rules:
        text = rule.description or rule.kind
        if rule.kind == "never_together":
            ids = set(rule.employee_ids or ())
            if employee_id in ids:
                other = next(iter(ids - {employee_id}))
                if other in working.get(shift.id, set()):
                    who = names.get(other, "the other person")
                    return rule, f"{who} is on this shift, and your rule says \"{text}\"."
            continue
        if not rule.covers(employee_id):
            continue
        if rule.kind == "max_shifts" and shift.id in rule.shift_ids:
            if len((mine | {shift.id}) & rule.shift_ids) > rule.limit:
                return rule, f"it would break your rule \"{text}\"."
        elif rule.kind == "max_days_per_week" and len(my_days) > rule.limit:
            return rule, f"it would be more days than your rule allows: \"{text}\"."
        elif rule.kind == "max_consecutive_days":
            if longest_run(my_days | outside, {day}) > rule.limit:
                return rule, f"it would be too many days in a row: \"{text}\"."
    return None
