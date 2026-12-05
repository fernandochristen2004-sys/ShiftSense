"""Manager locks: put someone on a shift, or keep them off it."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from api.deps import get_session
from api.main import app
from services.locks import solver_locks

MONDAY = date(2026, 11, 23)
WEEK = f"/weeks/{MONDAY.isoformat()}"


# The merge every solve uses (no database)


def test_locks_and_exclusions_are_merged_for_the_solver():
    locked, excluded = solver_locks(
        {1: {"cook": [10]}}, {2: [11]}, excluded={3: [12]}, extra={1: {"server": [13]}}
    )
    assert locked == {1: {"cook": [10], "server": [13]}}
    assert excluded == {2: [11], 3: [12]}


def test_a_call_out_wins_over_a_must_work_lock():
    locked, excluded = solver_locks({1: {"cook": [10, 14]}}, {}, excluded={1: [10]})
    assert locked == {1: {"cook": [14]}}
    assert excluded == {1: [10]}


def test_nothing_locked_gives_none():
    assert solver_locks({}, {}) == (None, None)


# Through the API


@pytest.fixture
def client(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def demo(db):
    from services.demo import seed_demo_restaurant

    return seed_demo_restaurant(db, employee_count=25)


def _base(demo) -> str:
    return f"/restaurants/{demo.restaurant_id}"


def _draft(client, demo) -> dict:
    response = client.post(_base(demo) + WEEK + "/drafts", json={"deterministic": True})
    assert response.status_code == 200, response.text
    return response.json()["schedule"]


def _publish(client, demo, schedule) -> dict:
    response = client.post(
        _base(demo) + f"/schedules/{schedule['id']}/publish",
        json={"expected_row_version": schedule["row_version"], "accept_shortages": True},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _people(schedule) -> set[tuple[int, str, int]]:
    return {(a["shift_id"], a["role"], a["employee_id"]) for a in schedule["assignments"]}


def _lock(client, demo, **body):
    return client.post(_base(demo) + "/locks", json=body)


def _someone_new(client, demo, schedule):
    """A (shift, role, person) the draft didn't use that the API accepts as a lock."""
    shifts = client.get(_base(demo) + WEEK + "/shifts").json()
    staff = client.get(_base(demo) + "/employees").json()
    placed = _people(schedule)
    for shift in shifts:
        on_shift = {e for s, _, e in placed if s == shift["id"]}
        for need in shift["requirements"]:
            for person in staff:
                if need["role"] not in person["skills"] or person["id"] in on_shift:
                    continue
                response = _lock(
                    client, demo, shift_id=shift["id"], employee_id=person["id"],
                    kind="must_work", role=need["role"],
                )
                if response.status_code == 201:
                    return shift, need["role"], person, response.json()
    raise AssertionError("No lock could be added")


def test_a_locked_person_is_placed_in_the_next_draft(client, demo):
    first = _draft(client, demo)
    shift, role, person, lock = _someone_new(client, demo, first)

    assert lock["kind"] == "must_work" and lock["role"] == role
    assert lock["employee_name"] == person["display_name"]
    listed = client.get(_base(demo) + WEEK + "/locks").json()
    assert [entry["id"] for entry in listed] == [lock["id"]]

    second = _draft(client, demo)
    assert (shift["id"], role, person["id"]) in _people(second)


def test_a_kept_off_person_is_left_out(client, demo):
    first = _draft(client, demo)
    shift_id, _, employee_id = min(_people(first))

    response = _lock(client, demo, shift_id=shift_id, employee_id=employee_id, kind="must_not_work")
    assert response.status_code == 201, response.text
    assert response.json()["role"] is None

    second = _draft(client, demo)
    assert not any(s == shift_id and e == employee_id for s, _, e in _people(second))


def test_update_schedule_applies_a_new_lock_with_few_changes(client, demo):
    live = _publish(client, demo, _draft(client, demo))
    shift, role, person, _ = _someone_new(client, demo, live)

    response = client.post(_base(demo) + WEEK + "/repair", json={"deterministic": True})
    assert response.status_code == 200, response.text
    updated = response.json()["schedule"]
    assert (shift["id"], role, person["id"]) in _people(updated)
    assert 0 < len(updated["changes"]) <= 6
    _publish(client, demo, updated)


def test_a_call_out_wins_over_a_lock(client, demo):
    live = _publish(client, demo, _draft(client, demo))
    shift_id, role, employee_id = min(_people(live))
    assert _lock(
        client, demo, shift_id=shift_id, employee_id=employee_id, kind="must_work", role=role
    ).status_code == 201

    callout = client.post(
        _base(demo) + "/callouts",
        json={"shift_id": shift_id, "employee_id": employee_id, "rest_of_day": False},
    )
    assert callout.status_code == 201, callout.text
    response = client.post(_base(demo) + WEEK + "/repair", json={"deterministic": True})
    assert response.status_code == 200, response.text
    repaired = response.json()["schedule"]
    if repaired is not None:
        assert not any(s == shift_id and e == employee_id for s, _, e in _people(repaired))


def test_locking_someone_who_called_out_is_refused(client, demo):
    live = _publish(client, demo, _draft(client, demo))
    shift_id, role, employee_id = min(_people(live))
    client.post(
        _base(demo) + "/callouts",
        json={"shift_id": shift_id, "employee_id": employee_id, "rest_of_day": False},
    )
    response = _lock(
        client, demo, shift_id=shift_id, employee_id=employee_id, kind="must_work", role=role
    )
    assert response.status_code == 409
    assert "called out" in response.json()["detail"]["message"]


def test_a_role_the_shift_does_not_need_is_refused(client, demo):
    shift = client.get(_base(demo) + WEEK + "/shifts").json()[0]
    person = client.get(_base(demo) + "/employees").json()[0]
    response = _lock(
        client, demo, shift_id=shift["id"], employee_id=person["id"], kind="must_work",
        role="astronaut",
    )
    assert response.status_code == 422
    assert "doesn't need" in response.json()["detail"]["message"]


def test_someone_without_the_role_is_refused(client, demo):
    shifts = client.get(_base(demo) + WEEK + "/shifts").json()
    staff = client.get(_base(demo) + "/employees").json()
    for shift in shifts:
        for need in shift["requirements"]:
            outsider = next((p for p in staff if need["role"] not in p["skills"]), None)
            if outsider:
                response = _lock(
                    client, demo, shift_id=shift["id"], employee_id=outsider["id"],
                    kind="must_work", role=need["role"],
                )
                assert response.status_code == 422
                assert "doesn't work as" in response.json()["detail"]["message"]
                return
    pytest.skip("Everyone has every role in this demo")


def test_more_locks_than_the_role_needs_are_refused(client, demo):
    shifts = client.get(_base(demo) + WEEK + "/shifts").json()
    staff = client.get(_base(demo) + "/employees").json()
    for shift in shifts:
        for need in shift["requirements"]:
            accepted = 0
            for person in staff:
                if need["role"] not in person["skills"]:
                    continue
                response = _lock(
                    client, demo, shift_id=shift["id"], employee_id=person["id"],
                    kind="must_work", role=need["role"],
                )
                if response.status_code == 201:
                    accepted += 1
                elif accepted == need["count"]:
                    assert response.status_code == 409
                    assert "already locked on" in response.json()["detail"]["message"]
                    return
    pytest.skip("No role had enough free people to fill up")


def test_a_lock_replaces_the_old_one_and_can_be_removed(client, demo):
    first = _draft(client, demo)
    shift_id, role, employee_id = min(_people(first))
    on = _lock(client, demo, shift_id=shift_id, employee_id=employee_id, kind="must_work", role=role)
    off = _lock(client, demo, shift_id=shift_id, employee_id=employee_id, kind="must_not_work")
    assert on.status_code == 201 and off.status_code == 201
    assert on.json()["id"] == off.json()["id"]  # the same lock, changed

    assert client.delete(_base(demo) + f"/locks/{off.json()['id']}").status_code == 204
    assert client.get(_base(demo) + WEEK + "/locks").json() == []
    assert client.delete(_base(demo) + f"/locks/{off.json()['id']}").status_code == 404


def test_removing_a_shift_removes_its_locks(client, demo):
    shift = client.get(_base(demo) + WEEK + "/shifts").json()[0]
    person = next(
        p for p in client.get(_base(demo) + "/employees").json()
    )
    assert _lock(
        client, demo, shift_id=shift["id"], employee_id=person["id"], kind="must_not_work"
    ).status_code == 201

    assert client.delete(_base(demo) + f"/shifts/{shift['id']}").status_code in (200, 204)
    assert client.get(_base(demo) + WEEK + "/locks").json() == []


def test_options_and_risk_still_work_with_locks(client, demo):
    live = _publish(client, demo, _draft(client, demo))
    _someone_new(client, demo, live)
    risk = client.get(_base(demo) + WEEK + "/risk")
    assert risk.status_code == 200, risk.text


def test_someone_not_available_is_refused_with_the_reason(client, demo):
    shifts = client.get(_base(demo) + WEEK + "/shifts").json()
    staff = client.get(_base(demo) + "/employees").json()
    for shift in shifts:
        for need in shift["requirements"]:
            for person in staff:
                if need["role"] not in person["skills"]:
                    continue
                response = _lock(
                    client, demo, shift_id=shift["id"], employee_id=person["id"],
                    kind="must_work", role=need["role"],
                )
                if response.status_code == 409 and "available" in response.json()["detail"]["message"]:
                    assert person["display_name"] in response.json()["detail"]["message"]
                    return
                if response.status_code == 201:
                    client.delete(_base(demo) + f"/locks/{response.json()['id']}")
    pytest.skip("Everyone is available for every shift in this demo")


def test_a_kept_off_person_is_never_offered_as_cover(client, db, demo):
    from optimizer.synthetic_data import pick_callout

    live = _publish(client, demo, _draft(client, demo))
    engine = {}
    for a in live["assignments"]:
        engine.setdefault(a["shift_id"], {}).setdefault(a["role"], []).append(a["employee_id"])
    for seed in range(20):
        shift_id, employee_id = pick_callout(engine, seed=seed)
        callout = client.post(
            _base(demo) + "/callouts",
            json={"shift_id": shift_id, "employee_id": employee_id, "rest_of_day": False},
        )
        assert callout.status_code == 201
        options = client.post(
            _base(demo) + WEEK + "/repair-options",
            json={"shift_id": shift_id, "employee_id": employee_id},
        ).json()
        covers = [o["cover"]["employee_id"] for o in options["options"] if o["cover"]]
        if covers:
            break
        client.delete(_base(demo) + f"/callouts/{callout.json()['id']}")
    else:
        pytest.skip("No call-out had cover")

    best = covers[0]
    assert _lock(client, demo, shift_id=shift_id, employee_id=best, kind="must_not_work").status_code == 201
    again = client.post(
        _base(demo) + WEEK + "/repair-options",
        json={"shift_id": shift_id, "employee_id": employee_id},
    ).json()
    assert best not in [o["cover"]["employee_id"] for o in again["options"] if o["cover"]]
