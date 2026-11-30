"""The manager's own rules in the engine: the solver obeys them, the validator
catches them, and the one-seat check explains them."""

from datetime import datetime, timedelta, timezone

import pytest

from optimizer.custom_rules import longest_run, seat_breaks, violations
from optimizer.engine import generate, repair
from optimizer.models import (
    CustomRule,
    DateTimeShift,
    Employee,
    FixedAssignment,
    SchedulingPolicy,
    ShiftRequirement,
)

MONDAY = datetime(2026, 11, 30, tzinfo=timezone.utc)


def person(id_, name, skills=("cook",), max_hours=60):
    return Employee(id=id_, name=name, skills=frozenset(skills), max_hours=max_hours,
                    datetime_availability=((MONDAY - timedelta(days=14),
                                            MONDAY + timedelta(days=21)),))


def shift(id_, day, start=10, hours=4, cooks=1, minimum=None):
    starts = MONDAY + timedelta(days=day, hours=start)
    return DateTimeShift(id=id_, starts_at=starts, ends_at=starts + timedelta(hours=hours),
                         requirements=(ShiftRequirement("cook", cooks, minimum),))


def policy(*rules, partial=True):
    return SchedulingPolicy(allow_partial_coverage=partial, custom_rules=tuple(rules))


def on(result, shift_id):
    return sorted(result.assignments[shift_id]["cook"])


PRIYA, BEN, HIRO = person(1, "Priya"), person(2, "Ben"), person(3, "Hiro")


def test_never_together():
    rule = CustomRule("never_together", frozenset({1, 2}), description="Never Priya with Ben")

    result = generate([PRIYA, BEN, HIRO], [shift(10, 0, cooks=2)], policy(rule),
                      deterministic=True)

    assert result.validation_errors == ()
    assert 3 in on(result, 10) and on(result, 10) != [1, 2]


def test_never_together_leaves_a_seat_empty_when_they_are_the_only_two():
    rule = CustomRule("never_together", frozenset({1, 2}))

    result = generate([PRIYA, BEN], [shift(10, 0, cooks=2, minimum=0)], policy(rule),
                      deterministic=True)

    assert len(on(result, 10)) == 1
    assert result.shortages[0].missing == 1


def test_max_shifts_of_a_kind():
    late = [shift(20 + d, d, start=22, minimum=0) for d in range(3)]
    rule = CustomRule("max_shifts", frozenset({1}), limit=2,
                      shift_ids=frozenset(s.id for s in late), description="Priya at most 2 Late")

    result = generate([PRIYA], late, policy(rule), deterministic=True)

    assert sum(1 for s in late if result.assignments[s.id]["cook"]) == 2
    assert result.validation_errors == ()


def test_max_days_per_week_counts_days_not_shifts():
    # Lunch and dinner on Monday is one day.
    shifts = [shift(30, 0, start=10, minimum=0), shift(31, 0, start=17, minimum=0)] + [
        shift(32 + d, d, minimum=0) for d in range(1, 5)
    ]
    rule = CustomRule("max_days_per_week", None, limit=2)

    result = generate([PRIYA], shifts, policy(rule), deterministic=True)

    days = {s.starts_at.date() for s in shifts if result.assignments[s.id]["cook"]}
    assert len(days) == 2
    assert result.validation_errors == ()


def test_days_in_a_row_counts_last_week():
    # Priya worked Saturday and Sunday last week; at most 3 in a row means Monday only.
    weekend = tuple(
        FixedAssignment(1, shift(90 + i, day)) for i, day in enumerate((-2, -1))
    )
    week = [shift(40 + d, d, minimum=0) for d in range(3)]
    rule = CustomRule("max_consecutive_days", None, limit=3, description="3 in a row")

    result = generate([PRIYA], week, policy(rule), outside_assignments=weekend,
                      deterministic=True)

    worked = [s.id for s in week if result.assignments[s.id]["cook"]]
    # All three would make Sat to Wed = 5 in a row; Mon and Tue would make 4.
    assert len(worked) == 2 and worked != [40, 41]
    assert result.validation_errors == ()


def test_repair_follows_the_rules_too():
    # Hiro calls out; Ben is free but can't work with Priya, so the seat stays empty.
    rule = CustomRule("never_together", frozenset({1, 2}))
    shifts = [shift(10, 0, cooks=2, minimum=0)]
    original = {10: {"cook": [1, 3]}}

    result = repair([PRIYA, BEN, HIRO], shifts, policy(rule), original,
                    excluded_assignments={10: [3]}, deterministic=True)

    assert on(result, 10) == [1]
    assert result.validation_errors == ()


def test_validator_names_the_broken_rule():
    rule = CustomRule("never_together", frozenset({1, 2}), description="Never Priya with Ben")

    errors = violations([PRIYA, BEN], [shift(10, 0, cooks=2)], {10: {"cook": [1, 2]}},
                        (rule,), timezone.utc)

    assert errors == ['Shift 10: Priya and Ben are both on this shift: "Never Priya with Ben".']


@pytest.mark.parametrize("rule, expected", [
    (CustomRule("never_together", frozenset({1, 2}), description="Never Priya with Ben"),
     'Ben is on this shift, and your rule says "Never Priya with Ben".'),
    (CustomRule("max_days_per_week", frozenset({1}), limit=1, description="Priya 1 day"),
     'it would be more days than your rule allows: "Priya 1 day".'),
    (CustomRule("max_consecutive_days", None, limit=1, description="1 in a row"),
     'it would be too many days in a row: "1 in a row".'),
    (CustomRule("max_shifts", None, limit=1, shift_ids=frozenset({11, 12}),
                description="1 Late"), 'it would break your rule "1 Late".'),
])
def test_seat_check_explains_each_kind(rule, expected):
    shifts = {10: shift(10, 0), 11: shift(11, 1), 12: shift(12, 2)}
    working = {10: {2}, 11: {1}}  # Ben on Monday, Priya on Tuesday
    target = shifts[12] if rule.kind == "max_shifts" else shifts[10]

    reason = seat_breaks((rule,), 1, target, working, shifts, timezone.utc,
                         names={1: "Priya", 2: "Ben"})

    assert reason == expected


def test_seat_check_passes_when_no_rule_applies():
    rule = CustomRule("max_days_per_week", frozenset({2}), limit=0)  # only Ben

    assert seat_breaks((rule,), 1, shift(10, 0), {}, {10: shift(10, 0)}, timezone.utc) is None


def test_longest_run():
    days = {MONDAY.date() + timedelta(days=d) for d in (0, 1, 2, 4)}

    assert longest_run(days, {MONDAY.date()}) == 3
    assert longest_run(days, {MONDAY.date() + timedelta(days=4)}) == 1


def test_bad_rules_are_refused():
    with pytest.raises(ValueError):
        CustomRule("never_together", frozenset({1}))
    with pytest.raises(ValueError):
        CustomRule("max_days_per_week", None, limit=-1)
    with pytest.raises(ValueError):
        CustomRule("sometimes", None)
