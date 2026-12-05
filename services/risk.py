"""Call-out risk: what happens to the week if each scheduled person calls out.

For every assignment in the published schedule, simulate that person calling
out (off for the rest of the day, like a real call-out) and ask the engine for
the best repair. The result says, before anything goes wrong, which call-outs
the restaurant can absorb and which would leave it short.

Most call-outs are covered by a direct swap; those are answered without the
solver (services.direct_swap explains why the answer is the same). The rest are
independent repairs, run in parallel threads: OR-Tools releases Python's GIL
while solving, so threads use every CPU core the server actually has.
"""

import math
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from optimizer import engine
from optimizer.models import ScheduleResult
from services.callouts import exclusions_for_callouts, merge_exclusions
from services.locks import solver_locks
from services.explanations import CalloutExplanation, explain_exclusions
from services.loading import WeekInputs, load_restaurant, load_week
from services.direct_swap import DirectSwap
from services.scheduling import current_published, full_original_schedule, week_callouts
from services.weeks import week_bounds

RiskLevel = Literal["covered", "short", "no_fix"]


@dataclass(frozen=True)
class CalloutRisk:
    """The outcome if one person calls out of one shift."""

    shift_id: int
    employee_id: int
    role: str
    level: RiskLevel
    extra_missing: int | None  # positions left unfilled; None when no repair exists
    changes: int | None        # changes the repair needs; None when no repair exists
    why: CalloutExplanation | None = None  # why no repair exists (no_fix only)


@dataclass(frozen=True)
class RiskReport:
    schedule_id: int
    baseline_missing: int  # positions already short before any new call-out
    risks: list[CalloutRisk]
    week_fixable: bool = True  # False: recorded call-outs already can't be repaired
    blocker: CalloutExplanation | None = None  # why, when week_fixable is False

    @property
    def at_risk(self) -> list[CalloutRisk]:
        return [risk for risk in self.risks if risk.level != "covered"]


def _missing(result: ScheduleResult) -> int:
    return sum(shortage.missing for shortage in result.shortages)


def cpu_limit(cgroup: Path = Path("/sys/fs/cgroup")) -> float | None:
    """CPUs this container may use (its cgroup quota), or None if unlimited.

    os.cpu_count() reports the host's cores even when a hosting plan allows a
    fraction of one, so threads sized from it would only fight each other.
    """
    try:
        quota, period = (cgroup / "cpu.max").read_text().split()  # cgroup v2
        return None if quota == "max" else int(quota) / int(period)
    except (OSError, ValueError):
        pass
    try:  # cgroup v1
        quota = int((cgroup / "cpu" / "cpu.cfs_quota_us").read_text())
        period = int((cgroup / "cpu" / "cpu.cfs_period_us").read_text())
        return quota / period if quota > 0 else None
    except (OSError, ValueError):
        return None


def default_workers() -> int:
    cores = os.cpu_count() or 1
    limit = cpu_limit()
    if limit is not None:
        cores = min(cores, max(1, math.floor(limit)))
    return min(8, cores)


def _repair(inputs: WeekInputs, original, excluded) -> ScheduleResult:
    # The report only uses how short the week ends up and how many changes
    # the repair needs. The solver settles both before fairness (its last
    # priority), so fairness is switched off here: same numbers, less work.
    locked, excluded = solver_locks(inputs.locked, inputs.kept_off, excluded)
    return engine.repair(
        employees=inputs.employees,
        shifts=inputs.shifts,
        policy=replace(inputs.policy, fairness_enabled=False),
        original_schedule=original,
        outside_assignments=inputs.outside_assignments,
        locked_assignments=locked,
        excluded_assignments=excluded,
        scheduling_timezone=inputs.timezone,
        deterministic=True,
    )


def callout_risk(
    session: Session,
    restaurant_id: int,
    week_start: date,
    max_workers: int | None = None,
    shortcut: bool = True,
) -> RiskReport:
    """Simulate a call-out for every assignment in the week's published schedule.

    Call-outs already recorded for the week are taken into account, and people
    already called out of a shift are skipped. Nothing is saved.
    shortcut=False runs the solver for every call-out (tests compare the two).
    """
    restaurant = load_restaurant(session, restaurant_id)
    period_start, period_end = week_bounds(week_start, ZoneInfo(restaurant.timezone))
    inputs = load_week(session, restaurant_id, period_start, period_end)

    published = current_published(session, restaurant_id, period_start)
    if published is None:
        raise LookupError("There is no published schedule for that week to check.")

    original = full_original_schedule(session, published.id, inputs)
    # Call-outs, plus the manager's "keep off" locks: both keep people out.
    recorded = merge_exclusions(
        exclusions_for_callouts(week_callouts(session, inputs), inputs.shifts, inputs.timezone),
        inputs.kept_off,
    ) or {}
    shifts_by_id = {shift.id: shift for shift in inputs.shifts}

    candidates = [
        (shift_id, role, employee_id)
        for shift_id, roles in sorted(original.items())
        for role, employee_ids in roles.items()
        for employee_id in sorted(employee_ids)
        if employee_id not in recorded.get(shift_id, [])
    ]

    def excluded_with(candidate):
        shift_id, _, employee_id = candidate
        simulated = exclusions_for_callouts(
            [(employee_id, shifts_by_id[shift_id], True)], inputs.shifts, inputs.timezone
        )
        return merge_exclusions(recorded, simulated)

    def simulate(candidate) -> ScheduleResult:
        return _repair(inputs, original, excluded_with(candidate))

    # If the call-outs already recorded can't be repaired, every simulation
    # would fail too and the report would mark everyone. Say so instead.
    baseline = _repair(inputs, original, recorded)
    if baseline.assignments is None:
        return RiskReport(
            schedule_id=published.id,
            baseline_missing=0,
            risks=[],
            week_fixable=False,
            blocker=explain_exclusions(inputs, original, recorded),
        )
    baseline_missing = _missing(baseline)

    # Direct swaps are only provably optimal when the baseline changed nothing
    # and the solver proved every stage optimal (see services.direct_swap).
    direct_swap = None
    if (
        shortcut
        and baseline.assignment_changes == 0
        and not baseline.validation_errors
        and baseline.stage_statuses
        and all(status == "OPTIMAL" for status in baseline.stage_statuses.values())
    ):
        direct_swap = DirectSwap(
            employees=inputs.employees,
            shifts=inputs.shifts,
            policy=inputs.policy,
            baseline=baseline.assignments,
            outside_assignments=inputs.outside_assignments,
            scheduling_timezone=inputs.timezone,
        )

    swaps: dict[tuple[int, str, int], int] = {}
    if direct_swap is not None:
        for candidate in candidates:
            changes = direct_swap.find(excluded_with(candidate), candidate[2])
            if changes is not None:
                swaps[candidate] = changes

    hard = [candidate for candidate in candidates if candidate not in swaps]
    workers = max_workers or default_workers()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        solved = dict(zip(hard, pool.map(simulate, hard)))

    risks = []
    for shift_id, role, employee_id in candidates:
        candidate = (shift_id, role, employee_id)
        if candidate in swaps:
            risks.append(
                CalloutRisk(shift_id, employee_id, role, "covered", 0, swaps[candidate])
            )
            continue
        result = solved[candidate]
        if result.assignments is None:
            why = explain_exclusions(
                inputs, original, excluded_with((shift_id, role, employee_id))
            )
            risks.append(CalloutRisk(shift_id, employee_id, role, "no_fix", None, None, why))
            continue
        extra = max(0, _missing(result) - baseline_missing)
        risks.append(CalloutRisk(
            shift_id,
            employee_id,
            role,
            "short" if extra else "covered",
            extra,
            result.assignment_changes,
        ))

    return RiskReport(schedule_id=published.id, baseline_missing=baseline_missing, risks=risks)
