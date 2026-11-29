"""A shortcut for call-out risk: cover a call-out with a direct swap.

Most simulated call-outs are easy: someone free, with the right role, can take
the empty seat without breaking a rule. For those, running the full solver is
wasted work. This module finds such a swap and proves it is exactly what the
solver would report, so the risk check can skip the solver.

Why the answer is exact. The shortcut is only used when the baseline (the
week with no new call-out) needed no changes and every solver stage was proven
optimal. Then for a call-out that empties r seats:

- The repair can't be better covered than the baseline (it has strictly fewer
  people to choose from), and the swap keeps the baseline's coverage. So the
  call-out leaves nobody extra short: "covered".
- Every repair must remove the r assignments of the person calling out (r
  changes) and, to keep the same coverage, put someone into r seats that the
  original didn't have (at least r more). The swap uses exactly those 2r
  changes, the fewest possible.

The final week is checked by the same independent validator the engine uses
for every solver result; if anything fails, the caller falls back to the solver.
"""

from datetime import timezone, tzinfo

from optimizer.models import DateTimeShift, Employee, FixedAssignment, SchedulingPolicy
from optimizer.repair import count_assignment_changes
from optimizer.timeutils import (
    datetime_shifts_overlap,
    datetime_shifts_violate_rest_policy,
    employee_is_available,
    shift_duration_minutes,
)
from optimizer.validator import validate_schedule

Schedule = dict[int, dict[str, list[int]]]


class DirectSwap:
    """Finds direct swaps for one week, sharing work across many call-outs."""

    def __init__(
        self,
        employees: list[Employee],
        shifts: list[DateTimeShift],
        policy: SchedulingPolicy,
        baseline: Schedule,
        outside_assignments: tuple[FixedAssignment, ...] = (),
        scheduling_timezone: tzinfo = timezone.utc,
    ):
        self.employees = sorted(employees, key=lambda employee: employee.id)
        self.shifts = list(shifts)
        self.shift_by_id = {shift.id: shift for shift in self.shifts}
        self.policy = policy
        self.baseline = baseline
        self.outside_assignments = outside_assignments
        self.timezone = scheduling_timezone
        self._available: dict[tuple[int, int], bool] = {}
        self._outside_by_employee: dict[int, list[DateTimeShift]] = {}
        for outside in outside_assignments:
            self._outside_by_employee.setdefault(outside.employee_id, []).append(outside.shift)

    def find(self, excluded: dict[int, list[int]], employee_id: int) -> int | None:
        """Changes for a direct-swap repair after `employee_id`'s call-out.

        `excluded` is every exclusion for the simulation (shift -> employees),
        including the call-out itself. Returns None when no direct swap works;
        the caller then asks the solver.
        """
        schedule = {
            shift_id: {role: list(ids) for role, ids in roles.items()}
            for shift_id, roles in self.baseline.items()
        }

        # Empty the seats of everyone now excluded. Only the person calling
        # out can be affected: the baseline already respects older exclusions.
        empty_seats = []
        for shift_id, excluded_ids in excluded.items():
            for role, ids in schedule.get(shift_id, {}).items():
                for gone in [e for e in ids if e in excluded_ids]:
                    if gone != employee_id:
                        return None
                    ids.remove(gone)
                    empty_seats.append((shift_id, role))

        if not empty_seats:
            return None

        if not self._fill(schedule, excluded, empty_seats):
            return None

        errors = validate_schedule(
            employees=self.employees,
            shifts=self.shifts,
            schedule=schedule,
            policy=self.policy,
            scheduling_timezone=self.timezone,
            outside_assignments=self.outside_assignments,
            excluded_assignments=excluded,
        )
        if errors:
            return None

        changes = count_assignment_changes(self.baseline, schedule)
        # One removal and one addition per seat; anything else means the
        # optimality argument above doesn't hold, so let the solver decide.
        if changes != 2 * len(empty_seats):
            return None
        return changes

    # Finding people for the empty seats

    def _fill(
        self, schedule: Schedule, excluded: dict[int, list[int]], seats: list[tuple[int, str]]
    ) -> bool:
        """Put a stand-in in every seat, trying other picks if one blocks the next.

        A call-out empties one seat per shift of the day (usually one or two),
        so trying every combination stays cheap.
        """
        if not seats:
            return True
        (shift_id, role), rest = seats[0], seats[1:]
        for stand_in in self._stand_ins(schedule, excluded, shift_id, role):
            schedule[shift_id][role].append(stand_in)
            if self._fill(schedule, excluded, rest):
                return True
            schedule[shift_id][role].remove(stand_in)
        return False

    def _stand_ins(
        self, schedule: Schedule, excluded: dict[int, list[int]], shift_id: int, role: str
    ):
        shift = self.shift_by_id[shift_id]
        on_shift = {e for ids in schedule[shift_id].values() for e in ids}
        unavailable = set(excluded.get(shift_id, ()))

        for employee in self.employees:
            if (
                role in employee.skills
                and employee.id not in on_shift
                and employee.id not in unavailable
                and self._is_available(employee, shift)
                and self._fits(schedule, employee, shift)
            ):
                yield employee.id

    def _is_available(self, employee: Employee, shift: DateTimeShift) -> bool:
        key = (employee.id, shift.id)
        if key not in self._available:
            self._available[key] = employee_is_available(employee, shift, self.timezone)
        return self._available[key]

    def _fits(self, schedule: Schedule, employee: Employee, shift: DateTimeShift) -> bool:
        """No overlap, enough rest and within max hours, given their other shifts."""
        own = [
            self.shift_by_id[shift_id]
            for shift_id, roles in schedule.items()
            if any(employee.id in ids for ids in roles.values())
        ]

        minutes = shift_duration_minutes(shift) + sum(shift_duration_minutes(s) for s in own)
        if minutes > employee.max_hours * 60:
            return False

        others = own + self._outside_by_employee.get(employee.id, [])
        return not any(self._clashes(other, shift) for other in others)

    def _clashes(self, first: DateTimeShift, second: DateTimeShift) -> bool:
        if datetime_shifts_overlap(first, second):
            return True
        return self.policy.enforce_minimum_rest and datetime_shifts_violate_rest_policy(
            first,
            second,
            self.policy.minimum_rest_hours * 60,
            self.policy.allow_split_shifts,
            self.policy.split_shift_min_break_minutes,
            self.policy.max_split_span_minutes,
        )
