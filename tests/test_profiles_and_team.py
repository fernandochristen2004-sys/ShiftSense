"""My account details, the restaurant's country, and the Team page's week view."""

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from api.auth import login_attempts
from api.deps import get_session
from api.main import app
PASSWORD = "correct horse"


@pytest.fixture
def browser(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    login_attempts._failures.clear()
    yield lambda: TestClient(app)
    app.dependency_overrides.clear()


REAL_AUTH = True


def _signed_up(browser, email="owner@example.com"):
    client = browser()
    response = client.post("/auth/signup", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    return client


def _owner(browser):
    client = _signed_up(browser)
    created = client.post("/restaurants", json={
        "name": "Spice Garden", "timezone": "Asia/Colombo", "roles": ["cook"],
    })
    assert created.status_code == 201, created.text
    return client, f"/restaurants/{created.json()['id']}"


# My account details

def test_a_new_account_has_an_empty_profile(browser):
    client = _signed_up(browser)

    profile = client.get("/auth/me/profile").json()

    assert profile["email"] == "owner@example.com"
    assert profile["first_name"] is None and profile["mobile"] is None
    assert profile["language"] == "en" and profile["visible_to_team"] is True
    assert client.get("/auth/me").json()["name"] is None


def test_details_are_saved_and_cleaned(browser):
    client = _signed_up(browser)

    saved = client.patch("/auth/me/profile", json={
        "first_name": "  Christen ", "last_name": "Fernando", "mobile": "+94  77 123 4567",
        "birth_date": "2004-05-01", "pronouns": "he/him", "employee_number": "E-1001",
        "emergency_name": "Amma", "emergency_phone": "+94 11 234 5678", "visible_to_team": False,
    })

    assert saved.status_code == 200, saved.text
    profile = saved.json()
    assert (profile["first_name"], profile["mobile"]) == ("Christen", "+94 77 123 4567")
    assert profile["birth_date"] == "2004-05-01" and profile["visible_to_team"] is False
    assert client.get("/auth/me/profile").json() == profile
    assert client.get("/auth/me").json()["name"] == "Christen Fernando"


def test_only_sent_fields_change_and_null_clears(browser):
    client = _signed_up(browser)
    client.patch("/auth/me/profile", json={"first_name": "Christen", "mobile": "+94 77 123 4567"})

    profile = client.patch("/auth/me/profile", json={"mobile": None}).json()

    assert profile["first_name"] == "Christen" and profile["mobile"] is None


@pytest.mark.parametrize(("change", "message"), [
    ({"mobile": "call me"}, "Mobile number: use digits"),
    ({"home_phone": "+94"}, "Home number: use digits"),
    ({"birth_date": (date.today() + timedelta(days=1)).isoformat()}, "real birth date"),
    ({"birth_date": "1850-01-01"}, "real birth date"),
    ({"first_name": "x" * 61}, "First name: at most 60"),
    ({"language": "fr"}, "Pick a language"),
    ({"visible_to_team": None}, "can't be left empty"),
])
def test_bad_details_are_refused_and_nothing_changes(browser, change, message):
    client = _signed_up(browser)
    client.patch("/auth/me/profile", json={"first_name": "Christen"})

    response = client.patch("/auth/me/profile", json={"last_name": "Fernando", **change})

    assert response.status_code == 422
    assert message in response.json()["detail"]["message"]
    assert client.get("/auth/me/profile").json()["last_name"] is None


def test_details_need_a_login(browser):
    client = browser()

    assert client.get("/auth/me/profile").status_code == 401
    assert client.patch("/auth/me/profile", json={"first_name": "X"}).status_code == 401


# The restaurant's country

def test_a_restaurant_country_is_set_and_cleared(browser):
    client, base = _owner(browser)
    assert client.get(base + "/settings").json()["country"] is None

    assert client.patch(base, json={"country": "LK"}).status_code == 200
    assert client.get(base + "/settings").json()["country"] == "LK"

    client.patch(base, json={"name": "Spice Garden Two"})  # country not sent: kept
    assert client.get(base + "/settings").json()["country"] == "LK"

    client.patch(base, json={"country": None})
    assert client.get(base + "/settings").json()["country"] is None


@pytest.mark.parametrize("bad", ["lk", "L1", "ÄÖ"])
def test_an_unknown_country_code_is_refused(browser, bad):
    client, base = _owner(browser)

    response = client.patch(base, json={"country": bad})

    assert response.status_code == 422


# The Team page: weekdays and the week's hours

def test_people_show_the_weekdays_they_can_work(browser):
    client, base = _owner(browser)
    person = client.post(base + "/employees", json={
        "display_name": "Jade", "max_hours": 25, "skills": ["cook"],
    }).json()
    assert person["weekdays"] == []

    client.put(f"{base}/employees/{person['id']}/availability/weekly", json={"rules": [
        {"weekday": 4, "start_time": "16:00", "end_time": "02:00"},
        {"weekday": 2, "start_time": "16:00", "end_time": "02:00"},
        {"weekday": 2, "start_time": "08:00", "end_time": "11:00"},
    ]})

    assert client.get(f"{base}/employees/{person['id']}").json()["weekdays"] == [2, 4]
    assert [e["weekdays"] for e in client.get(base + "/employees").json()] == [[2, 4]]


def test_a_week_with_no_schedule_has_no_hours(browser):
    client, base = _owner(browser)

    hours = client.get(base + "/weeks/2026-11-30/hours").json()

    assert hours == {"source": None, "hours": []}
