"""Placing the people an uploaded schedule names, and filling the seats left empty.

Each rule a placement can break has a test, with the plain reason the manager
sees. The drafts that come out are checked by the engine's own validator before
saving (inside place_people), and by publishing them here.
"""

from datetime import date, time

import pytest
from sqlalchemy import select

from db import models as db_models
from services.availability import replace_weekly
from services.errors import ConflictError
from services.placing import Wanted, place_people
from services.restaurants import create_restaurant
from services.scheduling import fill_draft, publish_schedule, schedule_assignments
from services.shifts import Need
from services.staff import create_employee
from services.week_plans import PlannedShift, apply_plan

MONDAY = date(2026, 11, 30)
EVERY_DAY = [(day, time(6), time(23, 59)) for day in range(7)]


@pytest.fixture
def week(db):
    """A restaurant with a few shifts and staff with different limits."""
    restaurant = create_restaurant(db, "Lotus Kitchen", "Asia/Colombo", ["cook", "server", "dish"])
    rid = restaurant.id
    people = {}

    def person(name, roles, hours=EVERY_DAY, max_hours=40):
        employee = create_employee(db, rid, display_name=name, max_hours=max_hours, skills=roles).employee
        if hours:
            replace_weekly(db, rid, employee.id, hours)
        people[name] = employee.id

    person("Priya Sharma", ["cook"])
    person("Ravi", ["cook"])
    person("Sara", ["server"], max_hours=8)
    person("Sam Lee", ["cook"])
    person("Sam Perera", ["cook"])
    person("Omar", ["server"], hours=None)  # no working hours set yet
    person("Asha", ["cook", "server"], hours=[(1, time(6), time(23))])  # Tuesdays only
    person("Mei", ["server"])

    shifts = apply_plan(db, rid, MONDAY, [
        PlannedShift(0, time(10), time(12), "Brunch", (Need("cook", 1, 0),)),
        PlannedShift(0, time(11), time(15), "Lunch", (Need("cook", 2, 0), Need("server", 1, 0))),
        PlannedShift(0, time(17), time(23), "Dinner", (Need("server", 1, 0),)),
        PlannedShift(1, time(11), time(15), "Lunch", (Need("cook", 1, 0), Need("server", 1, 0))),
    ], source="Test")
    db.flush()
    days = ["Mon", "Mon", "Mon", "Tue"]  # the order planned above
    ids = {f"{s.label} {day}": s.id for s, day in zip(shifts, days)}
    return restaurant, people, ids


def _place(db, restaurant, *wanted):
    return place_people(db, restaurant.id, MONDAY, [Wanted(*w) for w in wanted])


def _reasons(placement):
    return [(u.name, u.reason) for u in placement.unplaced]


# Following the paper


def test_the_named_people_go_into_their_seats(db, week):
    restaurant, people, ids = week

    placement = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya", "Ravi")),
                       (ids["Lunch Mon"], "server", ("Mei",)))

    assert placement.placed == 3 and placement.unplaced == [] and placement.not_saved is None
    draft = placement.schedule
    assert draft.status == "draft" and draft.solver_status == "FROM_UPLOAD"
    assignments = schedule_assignments(db, draft.id)
    assert sorted(assignments[ids["Lunch Mon"]]["cook"]) == sorted(
        [people["Priya Sharma"], people["Ravi"]]
    )
    # Every seat nobody was named for is listed as empty.
    assert {(s["shift_id"], s["role"], s["missing"]) for s in draft.shortages} == {
        (ids["Brunch Mon"], "cook", 1),
        (ids["Dinner Mon"], "server", 1),
        (ids["Lunch Tue"], "cook", 1),
        (ids["Lunch Tue"], "server", 1),
    }


def test_no_names_means_no_draft(db, week):
    restaurant, _, ids = week

    placement = _place(db, restaurant, (ids["Lunch Mon"], "cook", ()))

    assert placement.schedule is None and placement.placed == 0


# Each rule, with the reason the manager sees


@pytest.mark.parametrize(
    "shift, role, names, reason",
    [
        ("Lunch Mon", "cook", ("Kofi",), '"Kofi" isn\'t on your staff list.'),
        ("Lunch Mon", "cook", ("Sam",), '"Sam" could be Sam Lee or Sam Perera. Choose who on the schedule.'),
        ("Lunch Mon", "cook", ("Sara",), "Sara doesn't have the cook role."),
        ("Lunch Mon", "server", ("Omar",), "Omar hasn't said when they can work yet (Team page)."),
        ("Lunch Mon", "server", ("Asha",), "Asha isn't available then."),
        ("Lunch Mon", "cook", ("Priya", "Ravi", "Sam Lee"), "Only 2 cook needed here, so Sam Lee wasn't added."),
        ("Dinner Mon", "dish", ("Ravi",), "This shift doesn't need a dish."),
    ],
)
def test_a_seat_that_breaks_a_rule_stays_empty_with_the_reason(db, week, shift, role, names, reason):
    restaurant, _, ids = week

    placement = _place(db, restaurant, (ids[shift], role, names))

    assert _reasons(placement)[-1][1] == reason
    assert placement.schedule is not None  # the rest is still saved


def test_two_seats_in_one_shift(db, week):
    restaurant, _, ids = week

    placement = _place(db, restaurant, (ids["Lunch Tue"], "cook", ("Asha",)),
                       (ids["Lunch Tue"], "server", ("Asha",)))

    assert placement.placed == 1
    assert _reasons(placement) == [("Asha", "Asha is already on this shift.")]


def test_overlapping_shifts_keep_the_earlier_one(db, week):
    restaurant, _, ids = week

    placement = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya",)),
                       (ids["Brunch Mon"], "cook", ("Priya",)))

    # Brunch starts first, so Priya keeps it; lunch is the clash.
    assert _reasons(placement) == [("Priya", "Priya Sharma is already working Brunch on Mon then.")]


def test_max_hours(db, week):
    restaurant, _, ids = week

    placement = _place(db, restaurant, (ids["Lunch Mon"], "server", ("Sara",)),
                       (ids["Dinner Mon"], "server", ("Sara",)))

    # 4 hours at lunch fits her 8; another 6 at dinner doesn't.
    assert _reasons(placement) == [("Sara", "Sara would go over 8 hours this week.")]


def test_rest_between_shifts(db, week):
    restaurant, _, ids = week
    policy = db.scalar(select(db_models.SchedulingPolicy).where(
        db_models.SchedulingPolicy.restaurant_id == restaurant.id))
    policy.enforce_minimum_rest, policy.minimum_rest_minutes = True, 14 * 60
    db.flush()

    placement = _place(db, restaurant, (ids["Dinner Mon"], "server", ("Mei",)),
                       (ids["Lunch Tue"], "server", ("Mei",)))

    # Dinner ends at 23:00, Tuesday lunch starts at 11:00: 12 hours, not 14.
    assert _reasons(placement) == [("Mei", "Mei wouldn't get 14 hours' rest between this and Dinner on Mon.")]


# When the week can't have empty seats


def test_a_restaurant_that_requires_every_seat(db, week):
    restaurant, _, ids = week
    policy = db.scalar(select(db_models.SchedulingPolicy).where(
        db_models.SchedulingPolicy.restaurant_id == restaurant.id))
    policy.allow_partial_coverage = False
    db.flush()

    placement = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya",)))

    assert placement.schedule is None and placement.placed == 1
    assert "can't have empty seats" in placement.not_saved


def test_new_restaurants_allow_empty_seats(db):
    restaurant = create_restaurant(db, "New Place", "UTC", ["cook"])
    policy = db.scalar(select(db_models.SchedulingPolicy).where(
        db_models.SchedulingPolicy.restaurant_id == restaurant.id))

    assert policy.allow_partial_coverage is True


# Publishing and filling


def test_a_placed_draft_can_be_published(db, week):
    restaurant, _, ids = week
    draft = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya", "Ravi"))).schedule

    published = publish_schedule(db, draft.id, draft.row_version, accept_shortages=True)

    assert published.status == "published"


def test_filling_keeps_everyone_placed_and_staffs_the_rest(db, week):
    restaurant, people, ids = week
    draft = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya", "Ravi")),
                   (ids["Lunch Mon"], "server", ("Omar",))).schedule  # Omar can't: no hours

    outcome = fill_draft(db, restaurant.id, draft.id, deterministic=True)

    filled = outcome.schedule
    assert filled.status == "draft"
    assert filled.based_on_id == draft.based_on_id  # replaces the draft: same base
    assignments = schedule_assignments(db, filled.id)
    assert sorted(assignments[ids["Lunch Mon"]]["cook"]) == sorted(
        [people["Priya Sharma"], people["Ravi"]]
    )  # kept exactly
    assert len(assignments[ids["Lunch Mon"]]["server"]) == 1  # the empty seat is filled
    assert sum(s["missing"] for s in filled.shortages) < sum(s["missing"] for s in draft.shortages)


def test_only_a_draft_of_this_restaurant_can_be_filled(db, week):
    restaurant, _, ids = week
    draft = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya",))).schedule
    publish_schedule(db, draft.id, draft.row_version, accept_shortages=True)

    with pytest.raises(ConflictError, match="Only a draft"):
        fill_draft(db, restaurant.id, draft.id)

    other = create_restaurant(db, "Elsewhere", "UTC", ["cook"])
    with pytest.raises(LookupError):
        fill_draft(db, other.id, draft.id)


def test_a_filled_draft_can_be_published(db, week):
    restaurant, _, ids = week
    draft = _place(db, restaurant, (ids["Lunch Mon"], "cook", ("Priya",))).schedule
    filled = fill_draft(db, restaurant.id, draft.id, deterministic=True).schedule

    published = publish_schedule(db, filled.id, filled.row_version, accept_shortages=True)

    assert published.status == "published"
