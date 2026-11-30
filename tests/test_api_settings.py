"""Settings, rules and your account, through the API with real logins."""

import pytest
from fastapi.testclient import TestClient

from api.auth import login_attempts
from api.deps import get_session
from api.main import app

REAL_AUTH = True
PASSWORD = "correct horse"


@pytest.fixture
def browser(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    login_attempts._failures.clear()
    yield lambda: TestClient(app)
    app.dependency_overrides.clear()


def _owner(browser, email="owner@example.com"):
    client = browser()
    assert client.post("/auth/signup", json={"email": email, "password": PASSWORD}).status_code == 201
    created = client.post("/restaurants", json={
        "name": "Spice Garden", "timezone": "Asia/Colombo", "roles": ["cook", "server", "host"],
    })
    assert created.status_code == 201, created.text
    return client, f"/restaurants/{created.json()['id']}"


def _code(response) -> str:
    return response.json()["detail"]["code"]


def _add_shift(client, base, role="cook"):
    response = client.post(base + "/shifts", json={
        "local_date": "2026-11-24", "start_time": "10:00", "end_time": "14:00",
        "requirements": [{"role": role, "count": 1}],
    })
    assert response.status_code == 201, response.text


# Name, timezone and roles

def test_settings_show_name_timezone_and_roles(browser):
    client, base = _owner(browser)

    settings = client.get(base + "/settings").json()

    assert (settings["name"], settings["timezone"]) == ("Spice Garden", "Asia/Colombo")
    assert settings["timezone_locked"] is False
    assert [(r["name"], r["in_use"]) for r in settings["roles"]] == [
        ("cook", False), ("host", False), ("server", False),
    ]


def test_rename_the_restaurant_and_change_timezone_before_any_shifts(browser):
    client, base = _owner(browser)

    response = client.patch(base, json={"name": "  Spice   Garden Two ", "timezone": "Europe/London"})

    assert response.status_code == 200, response.text
    assert (response.json()["name"], response.json()["timezone"]) == (
        "Spice Garden Two", "Europe/London",
    )


def test_timezone_is_locked_once_there_are_shifts(browser):
    client, base = _owner(browser)
    _add_shift(client, base)

    assert client.get(base + "/settings").json()["timezone_locked"] is True
    response = client.patch(base, json={"timezone": "Europe/London"})
    assert response.status_code == 409
    assert "times would move" in response.json()["detail"]["message"]
    # Renaming still works.
    assert client.patch(base, json={"name": "New name"}).status_code == 200


def test_unknown_timezone_is_refused(browser):
    client, base = _owner(browser)

    assert client.patch(base, json={"timezone": "Mars/Base"}).status_code == 422


def test_rename_a_role_keeps_it_on_shifts(browser):
    client, base = _owner(browser)
    _add_shift(client, base, role="cook")
    cook = next(r for r in client.get(base + "/settings").json()["roles"] if r["name"] == "cook")

    response = client.patch(base + f"/skills/{cook['id']}", json={"name": "Line Cook"})

    assert response.status_code == 200, response.text
    assert response.json() == {"id": cook["id"], "name": "line cook", "in_use": True}
    shifts = client.get(base + "/weeks/2026-11-23/shifts").json()
    assert shifts[0]["requirements"][0]["role"] == "line cook"


def test_rename_to_an_existing_role_is_a_conflict(browser):
    client, base = _owner(browser)
    cook = next(r for r in client.get(base + "/settings").json()["roles"] if r["name"] == "cook")

    assert client.patch(base + f"/skills/{cook['id']}", json={"name": "server"}).status_code == 409


def test_delete_an_unused_role_but_not_a_used_one(browser):
    client, base = _owner(browser)
    _add_shift(client, base, role="cook")
    roles = {r["name"]: r for r in client.get(base + "/settings").json()["roles"]}
    assert roles["cook"]["in_use"] is True

    assert client.delete(base + f"/skills/{roles['host']['id']}").status_code == 204
    refused = client.delete(base + f"/skills/{roles['cook']['id']}")
    assert refused.status_code == 409
    assert [r["name"] for r in client.get(base + "/settings").json()["roles"]] == [
        "cook", "server",
    ]


def test_a_role_someone_has_is_in_use(browser):
    client, base = _owner(browser)
    client.post(base + "/employees", json={"display_name": "Noor", "max_hours": 30,
                                           "skills": ["server"]})

    roles = {r["name"]: r["in_use"] for r in client.get(base + "/settings").json()["roles"]}

    assert roles == {"cook": False, "host": False, "server": True}


def test_settings_of_someone_elses_restaurant_are_hidden(browser):
    _, base = _owner(browser)
    stranger, _ = _owner(browser, email="stranger@example.com")

    assert stranger.get(base + "/settings").status_code == 404
    assert stranger.patch(base, json={"name": "Mine now"}).status_code == 404
    assert stranger.put(base + "/rules", json={}).status_code in (404, 422)


# Rules

def test_new_restaurants_start_with_the_default_rules(browser):
    client, base = _owner(browser)

    assert client.get(base + "/rules").json() == {
        "rest_enabled": False, "rest_hours": 0, "split_shifts": False,
        "split_break_hours": 2.0, "split_span_hours": 13.0, "fair_hours": True,
        "allow_empty_seats": True, "default_max_hours": 40,
    }


def test_save_rules(browser):
    client, base = _owner(browser)
    rules = {
        "rest_enabled": True, "rest_hours": 10, "split_shifts": True,
        "split_break_hours": 2.5, "split_span_hours": 12, "fair_hours": False,
        "allow_empty_seats": False, "default_max_hours": 30,
    }

    response = client.put(base + "/rules", json=rules)

    assert response.status_code == 200, response.text
    assert client.get(base + "/rules").json() == {**rules, "split_span_hours": 12.0}


@pytest.mark.parametrize("change, message", [
    ({"rest_enabled": True, "rest_hours": 0}, "how many hours of rest"),
    ({"split_break_hours": 0.25}, "at least 30 minutes"),
    ({"split_break_hours": 6, "split_span_hours": 5}, "span longer than its break"),
    ({"rest_enabled": True, "rest_hours": 2, "split_shifts": True, "split_break_hours": 3},
     "shorter than the rest"),
])
def test_rules_that_dont_make_sense_are_refused(browser, change, message):
    client, base = _owner(browser)
    rules = {**client.get(base + "/rules").json(), **change}

    response = client.put(base + "/rules", json=rules)

    assert response.status_code == 422, response.text
    assert message in response.json()["detail"]["message"]


def test_rules_are_used_by_the_next_draft(browser):
    client, base = _owner(browser)
    client.put(base + "/rules", json={**client.get(base + "/rules").json(),
                                      "rest_enabled": True, "rest_hours": 12})
    # One cook; a late shift then an early one 6 hours later breaks a 12-hour rest.
    noor = client.post(base + "/employees", json={"display_name": "Noor", "max_hours": 40,
                                                  "skills": ["cook"]}).json()
    client.put(base + f"/employees/{noor['id']}/availability/weekly", json={"rules": [
        {"weekday": d, "start_time": "00:00", "end_time": "23:59"} for d in range(7)
    ]})
    for local_date, start, end in [("2026-11-24", "16:00", "23:00"), ("2026-11-25", "05:00", "09:00")]:
        client.post(base + "/shifts", json={
            "local_date": local_date, "start_time": start, "end_time": end,
            "requirements": [{"role": "cook", "count": 1, "min_count": 0}],
        })

    draft = client.post(base + "/weeks/2026-11-23/drafts", json={"deterministic": True}).json()

    assert len(draft["schedule"]["assignments"]) == 1  # not both: the rest rule held
    client.put(base + "/rules", json={**client.get(base + "/rules").json(), "rest_enabled": False})
    again = client.post(base + "/weeks/2026-11-23/drafts", json={"deterministic": True}).json()
    assert len(again["schedule"]["assignments"]) == 2


# Templates

def test_rename_a_template(browser):
    client, base = _owner(browser)
    _add_shift(client, base)
    template = client.post(base + "/templates", json={"name": "Normal week",
                                                      "week_start": "2026-11-23"}).json()
    client.post(base + "/templates", json={"name": "Busy week", "week_start": "2026-11-23"})

    renamed = client.patch(base + f"/templates/{template['id']}", json={"name": "Quiet week"})
    clash = client.patch(base + f"/templates/{template['id']}", json={"name": "Busy week"})

    assert renamed.status_code == 200 and renamed.json()["name"] == "Quiet week"
    assert clash.status_code == 409


# Your account

def test_change_password(browser):
    client, _ = _owner(browser)

    wrong = client.post("/auth/password", json={"current_password": "nope nope",
                                                "new_password": "a new password"})
    short = client.post("/auth/password", json={"current_password": PASSWORD,
                                                "new_password": "short"})
    ok = client.post("/auth/password", json={"current_password": PASSWORD,
                                             "new_password": "a new password"})

    assert wrong.status_code == 422  # not 401: you're still logged in
    assert short.status_code == 422
    assert ok.status_code == 204
    other = browser()
    assert other.post("/auth/login", json={"email": "owner@example.com",
                                           "password": PASSWORD}).status_code == 401
    assert other.post("/auth/login", json={"email": "owner@example.com",
                                           "password": "a new password"}).status_code == 200


def test_delete_account_needs_the_password_and_removes_your_restaurants(browser):
    client, base = _owner(browser)
    _add_shift(client, base)

    wrong = client.post("/auth/delete-account", json={"password": "nope nope"})
    assert wrong.status_code == 422
    assert client.get(base + "/settings").status_code == 200  # nothing deleted

    gone = client.post("/auth/delete-account", json={"password": PASSWORD})

    assert gone.status_code == 204
    assert client.get("/auth/me").status_code == 401  # logged out
    again = browser()
    assert again.post("/auth/login", json={"email": "owner@example.com",
                                           "password": PASSWORD}).status_code == 401
    # The email is free to sign up with again, and the old restaurant is gone.
    assert again.post("/auth/signup", json={"email": "owner@example.com",
                                            "password": PASSWORD}).status_code == 201
    assert again.get("/restaurants").json() == []


def test_a_guest_can_delete_without_a_password(browser):
    guest = browser()
    assert guest.post("/auth/guest").status_code == 201
    assert guest.post("/restaurants/demo").status_code == 200

    assert guest.post("/auth/delete-account", json={}).status_code == 204
    assert guest.get("/auth/me").status_code == 401


def test_account_changes_need_a_login(browser):
    client = browser()

    assert client.post("/auth/password", json={"current_password": "x",
                                               "new_password": "yyyyyyyy"}).status_code == 401
    assert client.post("/auth/delete-account", json={}).status_code == 401
