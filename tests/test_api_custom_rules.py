"""A manager's own rules through the API: saving, using them, and clashes."""

import pytest
from fastapi.testclient import TestClient

from api.auth import login_attempts
from api.deps import get_session
from api.main import app

REAL_AUTH = True
WEEK = "2030-12-02"  # a Monday far ahead, so it always counts as upcoming
TUESDAY = "2030-12-03"


@pytest.fixture
def owner(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    login_attempts._failures.clear()
    client = TestClient(app)
    client.post("/auth/signup", json={"email": "owner@example.com", "password": "correct horse"})
    rid = client.post("/restaurants", json={
        "name": "Spice Garden", "timezone": "UTC", "roles": ["cook"],
    }).json()["id"]
    base = f"/restaurants/{rid}"
    staff = {}
    for name in ("Priya", "Ben", "Hiro"):
        person = client.post(base + "/employees", json={
            "display_name": name, "max_hours": 40, "skills": ["cook"],
        }).json()
        client.put(f"{base}/employees/{person['id']}/availability/weekly", json={"rules": [
            {"weekday": d, "start_time": "00:00", "end_time": "00:00"} for d in range(7)
        ]})
        staff[name] = person["id"]
    yield client, base, staff
    app.dependency_overrides.clear()


def _shift(client, base, day=TUESDAY, cooks=2, label="Dinner", start="17:00", end="23:00"):
    response = client.post(base + "/shifts", json={
        "local_date": day, "start_time": start, "end_time": end, "label": label,
        "requirements": [{"role": "cook", "count": cooks, "min_count": 0}],
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _never_together(client, base, staff):
    return client.post(base + "/custom-rules", json={
        "kind": "never_together", "employee_id": staff["Priya"],
        "other_employee_id": staff["Ben"],
    })


def _names(draft, shift_id):
    return sorted(a["employee_name"] for a in draft["schedule"]["assignments"]
                  if a["shift_id"] == shift_id)


def test_add_and_list_rules_as_sentences(owner):
    client, base, staff = owner
    _shift(client, base, label="Late")

    added = _never_together(client, base, staff)
    client.post(base + "/custom-rules", json={
        "kind": "max_shifts", "employee_id": staff["Ben"], "label": "late", "limit": 2,
    })
    client.post(base + "/custom-rules", json={"kind": "max_consecutive_days", "limit": 5})

    assert added.status_code == 201, added.text
    listed = client.get(base + "/custom-rules").json()
    assert [r["text"] for r in listed["rules"]] == [
        "Never put Priya and Ben on the same shift",
        "Ben works at most 2 late shifts a week",
        "Everyone works at most 5 days in a row",
    ]
    assert listed["labels"] == ["Late"]


@pytest.mark.parametrize("body, message", [
    ({"kind": "never_together", "employee_id": "P", "other_employee_id": "P"}, "two different"),
    ({"kind": "never_together", "employee_id": "P"}, "Choose two people"),
    ({"kind": "max_days_per_week", "limit": 8}, "0 to 7"),
    ({"kind": "max_consecutive_days", "limit": 0}, "1 to 13"),
    ({"kind": "max_shifts", "limit": 2}, "which shifts"),
    ({"kind": "sometimes", "limit": 2}, "kind of rule"),
])
def test_rules_that_dont_make_sense_are_refused(owner, body, message):
    client, base, staff = owner
    body = {k: staff["Priya"] if v == "P" else v for k, v in body.items()}

    response = client.post(base + "/custom-rules", json=body)

    assert response.status_code == 422
    assert message in response.json()["detail"]["message"]


def test_drafts_follow_the_rules(owner):
    client, base, staff = owner
    dinner = _shift(client, base)
    _never_together(client, base, staff)

    draft = client.post(base + f"/weeks/{WEEK}/drafts", json={"deterministic": True}).json()

    assert "Hiro" in _names(draft, dinner) and _names(draft, dinner) != ["Ben", "Priya"]


def test_a_paused_rule_does_nothing(owner):
    client, base, staff = owner
    _shift(client, base, cooks=3)
    rule = _never_together(client, base, staff).json()["rule"]
    client.put(base + f"/custom-rules/{rule['id']}", json={
        "kind": "never_together", "employee_id": staff["Priya"],
        "other_employee_id": staff["Ben"], "enabled": False,
    })

    draft = client.post(base + f"/weeks/{WEEK}/drafts", json={"deterministic": True}).json()

    assert len(draft["schedule"]["assignments"]) == 3


def test_saving_a_rule_lists_upcoming_shifts_that_break_it(owner):
    client, base, staff = owner
    dinner = _shift(client, base, cooks=3)
    draft = client.post(base + f"/weeks/{WEEK}/drafts", json={"deterministic": True}).json()
    published = client.post(base + f"/schedules/{draft['schedule']['id']}/publish", json={
        "expected_row_version": draft["schedule"]["row_version"],
    })
    assert published.status_code == 200, published.text

    saved = _never_together(client, base, staff).json()

    assert saved["clashes"] == [{
        "week_start": WEEK, "shift_id": dinner, "shift_text": "Tue 3 Dec, Dinner",
        "message": 'Priya and Ben are both on this shift: '
                   '"Never put Priya and Ben on the same shift".',
        "status": "published",
    }]
    # Nothing was changed by saving the rule.
    week = client.get(base + f"/weeks/{WEEK}/schedules").json()
    assert [s["status"] for s in week] == ["published"]


def test_no_clashes_when_nothing_breaks_it(owner):
    client, base, staff = owner
    _shift(client, base, cooks=1)
    client.post(base + f"/weeks/{WEEK}/drafts", json={"deterministic": True})

    assert _never_together(client, base, staff).json()["clashes"] == []


def test_a_rule_about_someone_who_left_is_paused(owner):
    client, base, staff = owner
    _never_together(client, base, staff)

    client.patch(base + f"/employees/{staff['Ben']}", json={"status": "inactive"})

    rule = client.get(base + "/custom-rules").json()["rules"][0]
    assert rule["paused_because"] == "Ben has left"


def test_delete_a_rule(owner):
    client, base, staff = owner
    rule = _never_together(client, base, staff).json()["rule"]

    assert client.delete(base + f"/custom-rules/{rule['id']}").status_code == 204
    assert client.get(base + "/custom-rules").json()["rules"] == []


def test_default_weekly_hours_is_a_rule_setting(owner):
    client, base, _ = owner
    rules = client.get(base + "/rules").json()
    assert rules["default_max_hours"] == 40

    saved = client.put(base + "/rules", json={**rules, "default_max_hours": 25})

    assert saved.status_code == 200 and saved.json()["default_max_hours"] == 25
    assert client.put(base + "/rules", json={**rules, "default_max_hours": 0}).status_code == 422


def test_someone_elses_rules_are_hidden(owner, db):
    client, base, _ = owner
    stranger = TestClient(app)
    stranger.post("/auth/signup", json={"email": "s@example.com", "password": "correct horse"})

    assert stranger.get(base + "/custom-rules").status_code == 404


def test_the_demo_checks_its_own_week_even_though_it_is_in_the_past(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    try:
        guest = TestClient(app)
        guest.post("/auth/guest")
        base = f"/restaurants/{guest.post('/restaurants/demo').json()['id']}"
        guest.post(base + "/weeks/2026-11-23/drafts", json={"deterministic": True})

        saved = guest.post(base + "/custom-rules", json={"kind": "max_days_per_week", "limit": 1})

        assert saved.status_code == 201, saved.text
        assert saved.json()["clashes"], "the demo week should be checked"
    finally:
        app.dependency_overrides.clear()
