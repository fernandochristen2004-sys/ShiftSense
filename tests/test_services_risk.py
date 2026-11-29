"""Call-out risk: simulate every call-out in a published week."""

from datetime import date, datetime, timezone

import pytest

import services.risk as risk_module
from optimizer.models import DateTimeShift, Employee, SchedulingPolicy, ShiftRequirement
from services.demo import seed_demo_restaurant
from services.direct_swap import DirectSwap
from services.risk import callout_risk
from services.scheduling import (
    cancel_absence,
    generate_draft,
    publish_schedule,
    record_absence,
    repair_published,
    schedule_assignments,
)

MONDAY = date(2026, 11, 23)
NOW = datetime(2026, 11, 20, 9, 0, tzinfo=timezone.utc)


@pytest.fixture
def published(db):
    """A demo restaurant with its week published."""
    demo = seed_demo_restaurant(db, employee_count=25)
    draft = generate_draft(db, demo.restaurant_id, MONDAY, deterministic=True).schedule
    publish_schedule(db, draft.id, draft.row_version, accept_shortages=True, now=NOW)
    return demo, draft


def _assignment_count(db, schedule_id):
    return sum(
        len(ids)
        for roles in schedule_assignments(db, schedule_id).values()
        for ids in roles.values()
    )


def test_every_assignment_is_checked(db, published):
    demo, schedule = published

    report = callout_risk(db, demo.restaurant_id, MONDAY)

    assert report.schedule_id == schedule.id
    assert len(report.risks) == _assignment_count(db, schedule.id)
    assert report.baseline_missing == sum(s["missing"] for s in schedule.shortages)
    assert {risk.level for risk in report.risks} <= {"covered", "short", "no_fix"}

    # The demo week is tight: most call-outs can be absorbed, but not all.
    levels = [risk.level for risk in report.risks]
    assert levels.count("covered") > len(levels) // 2
    assert report.at_risk

    for risk in report.risks:
        if risk.level == "no_fix":
            assert risk.extra_missing is None and risk.changes is None
            assert " is off " in risk.why.summary
            assert risk.why.explanation.gaps
        else:
            assert risk.why is None
            assert risk.changes >= 1  # at least the called-out person comes off
            assert (risk.extra_missing > 0) == (risk.level == "short")


def test_predictions_match_real_repairs(db, published):
    """Recording the call-out and repairing gives the outcome the report predicted."""
    demo, _ = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)

    for level in ("covered", "no_fix"):
        risk = next(r for r in report.risks if r.level == level)
        savepoint = db.begin_nested()
        record_absence(db, demo.restaurant_id, risk.employee_id, risk.shift_id)
        outcome = repair_published(db, demo.restaurant_id, MONDAY, deterministic=True)

        if level == "no_fix":
            assert outcome.schedule is None
        else:
            assert outcome.schedule is not None
            missing = sum(s["missing"] for s in outcome.schedule.shortages)
            assert missing == report.baseline_missing
            assert outcome.schedule.assignment_changes == risk.changes
        savepoint.rollback()


def test_recorded_callouts_are_skipped(db, published):
    demo, schedule = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)
    covered = next(r for r in report.risks if r.level == "covered")

    record_absence(
        db, demo.restaurant_id, covered.employee_id, covered.shift_id, rest_of_day=False
    )
    after = callout_risk(db, demo.restaurant_id, MONDAY)

    checked = {(r.shift_id, r.employee_id) for r in after.risks}
    assert (covered.shift_id, covered.employee_id) not in checked
    assert len(after.risks) == len(report.risks) - 1


def test_an_unfixable_recorded_callout_is_reported_once(db, published):
    """If the week already can't be repaired, say so instead of marking everyone."""
    demo, _ = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)
    assert report.week_fixable
    no_fix = next(r for r in report.risks if r.level == "no_fix")

    record_absence(db, demo.restaurant_id, no_fix.employee_id, no_fix.shift_id)
    after = callout_risk(db, demo.restaurant_id, MONDAY)

    assert not after.week_fixable
    assert after.risks == []
    assert after.blocker == no_fix.why


def test_cancelling_the_callout_makes_the_week_fixable_again(db, published):
    demo, _ = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)
    no_fix = next(r for r in report.risks if r.level == "no_fix")
    absence = record_absence(db, demo.restaurant_id, no_fix.employee_id, no_fix.shift_id)
    assert not callout_risk(db, demo.restaurant_id, MONDAY).week_fixable

    cancel_absence(db, demo.restaurant_id, absence.id)

    assert callout_risk(db, demo.restaurant_id, MONDAY).week_fixable


def test_needs_a_published_schedule(db):
    demo = seed_demo_restaurant(db, employee_count=25)
    generate_draft(db, demo.restaurant_id, MONDAY, deterministic=True)

    with pytest.raises(LookupError, match="no published schedule"):
        callout_risk(db, demo.restaurant_id, MONDAY)


# Speed: direct swaps and lighter simulations, with the same answers


def _answers(report):
    return [
        (r.shift_id, r.employee_id, r.role, r.level, r.extra_missing, r.changes)
        for r in report.risks
    ]


def test_the_shortcut_gives_the_solvers_answer_for_every_callout(db, published):
    demo, _ = published

    with_swaps = callout_risk(db, demo.restaurant_id, MONDAY)
    solver_only = callout_risk(db, demo.restaurant_id, MONDAY, shortcut=False)

    assert _answers(with_swaps) == _answers(solver_only)
    assert [r.why for r in with_swaps.risks] == [r.why for r in solver_only.risks]


def test_skipping_fairness_gives_the_same_answers(db, published, monkeypatch):
    """Simulations skip the fairness stages; the full engine agrees on every call-out."""
    demo, _ = published
    light = callout_risk(db, demo.restaurant_id, MONDAY, shortcut=False)

    # The full engine, fairness included, as the risk check used to run it.
    monkeypatch.setattr(risk_module, "replace", lambda policy, **changes: policy)
    full = callout_risk(db, demo.restaurant_id, MONDAY, shortcut=False)

    assert _answers(light) == _answers(full)


def test_swap_predictions_match_real_repairs(db, published):
    """Call-outs answered by a direct swap, checked against a real recorded repair."""
    demo, _ = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)
    swaps = [r for r in report.risks if r.level == "covered"]
    samples = [r for r in swaps if r.changes == 2][:3] + [r for r in swaps if r.changes > 2][:1]
    assert samples

    for risk in samples:
        savepoint = db.begin_nested()
        record_absence(db, demo.restaurant_id, risk.employee_id, risk.shift_id)
        outcome = repair_published(db, demo.restaurant_id, MONDAY, deterministic=True)
        assert outcome.schedule is not None
        assert sum(s["missing"] for s in outcome.schedule.shortages) == report.baseline_missing
        assert outcome.schedule.assignment_changes == risk.changes
        savepoint.rollback()


def test_no_shortcut_once_the_week_already_needs_changes(db, published, monkeypatch):
    """With a call-out recorded, swaps aren't provably optimal, so the solver answers."""
    demo, _ = published
    report = callout_risk(db, demo.restaurant_id, MONDAY)
    covered = next(r for r in report.risks if r.level == "covered")
    record_absence(db, demo.restaurant_id, covered.employee_id, covered.shift_id)

    def refuse(*args, **kwargs):
        raise AssertionError("the shortcut must not be used")

    monkeypatch.setattr(risk_module, "DirectSwap", refuse)
    after = callout_risk(db, demo.restaurant_id, MONDAY)
    assert after.risks


START = datetime(2026, 11, 23, 9, tzinfo=timezone.utc)
END = datetime(2026, 11, 23, 17, tzinfo=timezone.utc)
COOK_SHIFT = DateTimeShift(
    id=1, starts_at=START, ends_at=END, requirements=(ShiftRequirement(skill="cook", count=1),)
)


def _person(employee_id, skill, available=True):
    return Employee(
        id=employee_id,
        name=f"Person {employee_id}",
        skills=frozenset({skill}),
        max_hours=40,
        datetime_availability=((START, END),) if available else (),
    )


def test_a_swap_is_one_change_off_and_one_on():
    swap = DirectSwap(
        [_person(1, "cook"), _person(2, "cook")],
        [COOK_SHIFT],
        SchedulingPolicy(),
        {1: {"cook": [1]}},
    )
    assert swap.find({1: [1]}, employee_id=1) == 2


@pytest.mark.parametrize(
    "other",
    [
        _person(2, "server"),  # wrong role
        _person(2, "cook", available=False),  # not available
    ],
)
def test_no_swap_when_nobody_else_can_work(other):
    swap = DirectSwap([_person(1, "cook"), other], [COOK_SHIFT], SchedulingPolicy(), {1: {"cook": [1]}})

    assert swap.find({1: [1]}, employee_id=1) is None


def test_no_swap_past_someones_max_hours():
    tired = Employee(
        id=2, name="Tired", skills=frozenset({"cook"}), max_hours=4,
        datetime_availability=((START, END),),
    )
    swap = DirectSwap([_person(1, "cook"), tired], [COOK_SHIFT], SchedulingPolicy(), {1: {"cook": [1]}})

    assert swap.find({1: [1]}, employee_id=1) is None


# How many solver threads the server gets


@pytest.mark.parametrize(
    "files, expected",
    [
        ({"cpu.max": "10000 100000\n"}, 0.1),  # Render's free plan: a tenth of a CPU
        ({"cpu.max": "200000 100000\n"}, 2.0),
        ({"cpu.max": "max 100000\n"}, None),
        ({"cpu/cpu.cfs_quota_us": "50000", "cpu/cpu.cfs_period_us": "100000"}, 0.5),
        ({"cpu/cpu.cfs_quota_us": "-1", "cpu/cpu.cfs_period_us": "100000"}, None),
        ({}, None),
    ],
)
def test_reads_the_containers_cpu_limit(tmp_path, files, expected):
    for name, content in files.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(content)

    assert risk_module.cpu_limit(tmp_path) == expected


@pytest.mark.parametrize("limit, cores, expected", [(0.1, 8, 1), (2.5, 8, 2), (None, 4, 4), (None, 32, 8)])
def test_threads_follow_the_cpu_limit(monkeypatch, limit, cores, expected):
    monkeypatch.setattr(risk_module, "cpu_limit", lambda: limit)
    monkeypatch.setattr(risk_module.os, "cpu_count", lambda: cores)

    assert risk_module.default_workers() == expected
