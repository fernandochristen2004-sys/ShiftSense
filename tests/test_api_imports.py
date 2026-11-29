"""The import endpoints: read a schedule file, then save the checked shifts.

The AI is swapped for a fake through the get_schedule_reader dependency.
"""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from api.deps import get_session
from api.imports import get_schedule_reader
from api.main import app
from services.errors import UnavailableError
from services.restaurants import create_restaurant
from services.schedule_import import MAX_BYTES
from services.staff import create_employee

MONDAY = date(2026, 11, 30)
JPEG = b"\xff\xd8\xff\xe0" + b"photo" * 10
ROWS = [
    {"day": "Mon", "start": "11:00", "end": "15:00", "label": "Lunch", "role": "cooks",
     "count": None, "names": ["Priya", "Ravi"], "note": None},
    {"day": "Fri", "start": "22:00", "end": None, "label": "Late", "role": "Dish",
     "count": 1, "names": ["Kofi"], "note": "end time smudged"},
]


class FakeReader:
    name = "fake"

    def __init__(self):
        self.answer = {"is_schedule": True, "rows": ROWS}
        self.error = None

    def read(self, document, media_type, roles):
        if self.error:
            raise self.error
        return self.answer


@pytest.fixture
def reader():
    return FakeReader()


@pytest.fixture
def client(db, reader):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    app.dependency_overrides[get_schedule_reader] = lambda: reader
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def base(db) -> str:
    restaurant = create_restaurant(db, "Lotus Kitchen", "Asia/Colombo", ["cook", "server"])
    for name in ("Priya", "Ravi"):
        create_employee(db, restaurant.id, display_name=name, max_hours=40, skills=["cook"])
    db.flush()
    return f"/restaurants/{restaurant.id}"


def _upload(client, base, data=JPEG, name="week48.jpg"):
    return client.post(f"{base}/imports", params={"file_name": name}, content=data,
                       headers={"Content-Type": "application/octet-stream"})


def _code(response) -> str:
    return response.json()["detail"]["code"]


# Reading


def test_reading_a_schedule(client, base):
    response = _upload(client, base)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["file_name"] == "week48.jpg" and body["import_id"] > 0
    lunch, late = body["rows"]
    assert lunch == {
        "day": 0, "start_time": "11:00:00", "end_time": "15:00:00", "label": "Lunch",
        "role": "cook", "role_written": "cooks", "count": 2, "names": ["Priya", "Ravi"],
        "problems": [],
    }
    assert late["end_time"] is None and late["role"] is None
    assert late["problems"] == [
        "End time unreadable.", '"Dish" isn\'t one of your roles.', "end time smudged."
    ]
    assert body["new_people"] == [{"name": "Kofi", "roles": ["dish"]}]
    assert body["new_roles"] == ["dish"]


@pytest.mark.parametrize(
    "data, status, code",
    [(b"", 422, "invalid"), (b"GIF89a", 422, "invalid"), (JPEG + b"x" * MAX_BYTES, 413, "too_large")],
)
def test_bad_files(client, base, data, status, code):
    response = _upload(client, base, data)

    assert response.status_code == status
    assert _code(response) == code


def test_the_ai_being_down(client, base, reader):
    reader.error = UnavailableError("Couldn't reach the schedule reader. Try again in a minute.")

    response = _upload(client, base)

    assert response.status_code == 503 and _code(response) == "unavailable"
    assert "Try again" in response.json()["detail"]["message"]


def test_no_ai_set_up_on_the_server(client, base, monkeypatch):
    app.dependency_overrides[get_schedule_reader] = lambda: None
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("SHIFTSENSE_AI_PROVIDER", raising=False)

    response = _upload(client, base)

    assert response.status_code == 503
    assert "isn't set up" in response.json()["detail"]["message"]


def test_not_a_schedule(client, base, reader):
    reader.answer = {"is_schedule": False, "rows": []}

    response = _upload(client, base)

    assert response.status_code == 422
    assert "doesn't look like a staff schedule" in response.json()["detail"]["message"]


def test_the_daily_limit(client, base, monkeypatch):
    monkeypatch.setenv("SHIFTSENSE_SITE_IMPORTS_PER_DAY", "1")
    assert _upload(client, base).status_code == 200

    response = _upload(client, base)

    assert response.status_code == 429 and _code(response) == "limit_reached"


def test_an_unknown_restaurant(client):
    response = _upload(client, "/restaurants/999999")

    assert response.status_code == 404


# Saving


def _save_body(**changes):
    body = {
        "week_start": MONDAY.isoformat(),
        "shifts": [
            {"weekday": 0, "start_time": "11:00", "end_time": "15:00", "label": "Lunch",
             "requirements": [{"role": "cook", "count": 2, "min_count": 0}]},
            {"weekday": 4, "start_time": "22:00", "end_time": "06:00", "label": "Late",
             "requirements": [{"role": "dish", "count": 1, "min_count": 0}]},
        ],
        "new_roles": ["dish"],
        "new_staff": [{"name": "Kofi", "roles": ["dish"]}],
    }
    body.update(changes)
    return body


def test_saving_the_checked_shifts(client, base):
    import_id = _upload(client, base).json()["import_id"]

    response = client.post(f"{base}/imports/{import_id}/save", json=_save_body())

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["roles_added"] == ["dish"] and body["staff_added"] == ["Kofi"]
    assert [(s["label"], s["local_date"], s["local_start"], s["local_end"]) for s in body["shifts"]] == [
        ("Lunch", "2026-11-30", "11:00:00", "15:00:00"),
        ("Late", "2026-12-04", "22:00:00", "06:00:00"),
    ]

    week = client.get(f"{base}/weeks/{MONDAY.isoformat()}/shifts").json()
    assert [s["label"] for s in week] == ["Lunch", "Late"]
    staff = client.get(f"{base}/employees").json()
    assert "Kofi" in {person["display_name"] for person in staff}


def test_saving_twice_or_into_a_full_week(client, base):
    first = _upload(client, base).json()["import_id"]
    assert client.post(f"{base}/imports/{first}/save", json=_save_body()).status_code == 201

    again = client.post(f"{base}/imports/{first}/save", json=_save_body())
    assert again.status_code == 409 and "already been saved" in again.json()["detail"]["message"]

    second = _upload(client, base).json()["import_id"]
    full = client.post(f"{base}/imports/{second}/save", json=_save_body())
    assert full.status_code == 409 and "already has shifts" in full.json()["detail"]["message"]


@pytest.mark.parametrize(
    "changes, message",
    [
        ({"shifts": []}, "shifts"),
        ({"new_roles": [], "new_staff": []}, "Unknown role"),  # "dish" was never added
        ({"week_start": "2026-12-01"}, "Monday"),
    ],
)
def test_saving_something_invalid(client, base, changes, message):
    import_id = _upload(client, base).json()["import_id"]

    response = client.post(f"{base}/imports/{import_id}/save", json=_save_body(**changes))

    assert response.status_code == 422 and message in response.json()["detail"]["message"]
    assert client.get(f"{base}/weeks/{MONDAY.isoformat()}/shifts").json() == []


def test_saving_an_import_that_doesnt_exist(client, base):
    response = client.post(f"{base}/imports/999999/save", json=_save_body())

    assert response.status_code == 404
