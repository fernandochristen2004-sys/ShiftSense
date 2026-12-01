"""The import endpoints: read a schedule file, then save the checked shifts.

The AI is swapped for a fake through the get_schedule_reader dependency.
"""

from datetime import date, time

import pytest
from fastapi.testclient import TestClient

from api.deps import get_session
from api.imports import get_schedule_reader
from api.main import app
from services.errors import UnavailableError
from services.availability import replace_weekly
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
    for name in ("Priya", "Ravi", "Asha"):
        member = create_employee(db, restaurant.id, display_name=name, max_hours=40, skills=["cook"])
        replace_weekly(db, restaurant.id, member.employee.id, [(d, time(6), time(23, 59)) for d in range(7)])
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
    assert "aren't available" in response.json()["detail"]["message"]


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


# Keeping the people from the schedule


def _with_people():
    body = _save_body()
    body["shifts"][0]["requirements"][0]["people"] = ["Priya", "Ravi"]
    body["shifts"][1]["requirements"][0]["people"] = ["Kofi"]
    return body


def test_saving_places_the_named_people(client, base):
    import_id = _upload(client, base).json()["import_id"]

    response = client.post(f"{base}/imports/{import_id}/save", json=_with_people())

    assert response.status_code == 201, response.text
    body = response.json()
    # Kofi is new: available any time, so he's placed on the overnight shift too.
    assert body["placed"] == 3 and body["schedule_id"] and body["not_saved"] is None
    assert body["unplaced"] == []
    draft = client.get(f"{base}/schedules/{body['schedule_id']}").json()
    assert draft["status"] == "draft"
    assert sorted(a["employee_name"] for a in draft["assignments"]) == ["Kofi", "Priya", "Ravi"]


def test_new_staff_are_available_any_time_and_existing_staff_keep_their_hours(client, base):
    import_id = _upload(client, base).json()["import_id"]
    client.post(f"{base}/imports/{import_id}/save", json=_with_people())
    staff = {e["display_name"]: e["id"] for e in client.get(f"{base}/employees").json()}

    kofi = client.get(f"{base}/employees/{staff['Kofi']}/availability").json()
    priya = client.get(f"{base}/employees/{staff['Priya']}/availability").json()

    assert [(r["weekday"], r["start_time"], r["end_time"]) for r in kofi["weekly"]] == [
        (d, "00:00:00", "00:00:00") for d in range(7)
    ]
    assert {(r["start_time"], r["end_time"]) for r in priya["weekly"]} == {("06:00:00", "23:59:00")}


def test_an_existing_person_who_is_off_is_still_not_placed(client, base):
    staff = {e["display_name"]: e["id"] for e in client.get(f"{base}/employees").json()}
    client.put(f"{base}/employees/{staff['Ravi']}/availability/weekly", json={"rules": []})
    import_id = _upload(client, base).json()["import_id"]

    body = client.post(f"{base}/imports/{import_id}/save", json=_with_people()).json()

    assert body["placed"] == 2
    assert [(u["name"], u["reason"]) for u in body["unplaced"]] == [
        ("Ravi", "Ravi hasn't said when they can work yet (Team page)."),
    ]


def test_without_names_there_is_no_draft(client, base):
    import_id = _upload(client, base).json()["import_id"]

    body = client.post(f"{base}/imports/{import_id}/save", json=_save_body()).json()

    assert body["schedule_id"] is None and body["placed"] == 0 and body["unplaced"] == []


def test_filling_the_empty_seats(client, base):
    import_id = _upload(client, base).json()["import_id"]
    body = _with_people()
    body["shifts"][0]["requirements"][0]["count"] = 3  # a seat nobody was named for
    draft_id = client.post(f"{base}/imports/{import_id}/save", json=body).json()["schedule_id"]

    response = client.post(f"{base}/schedules/{draft_id}/fill", json={"deterministic": True})

    assert response.status_code == 200, response.text
    filled = response.json()["schedule"]
    assert filled["based_on_id"] is None  # replaces the draft; nothing published yet
    names = sorted(a["employee_name"] for a in filled["assignments"])
    # Priya, Ravi and Kofi kept (Kofi is new, so available any time); Asha fills the seat.
    assert names == ["Asha", "Kofi", "Priya", "Ravi"]


def test_filling_something_that_isnt_a_draft(client, base):
    response = client.post(f"{base}/schedules/999999/fill", json={})

    assert response.status_code == 404


def test_your_own_rules_are_followed_when_placing(client, base):
    staff = {e["display_name"]: e["id"] for e in client.get(f"{base}/employees").json()}
    client.post(f"{base}/custom-rules", json={
        "kind": "never_together", "employee_id": staff["Priya"],
        "other_employee_id": staff["Ravi"],
    })
    import_id = _upload(client, base).json()["import_id"]

    body = client.post(f"{base}/imports/{import_id}/save", json=_with_people()).json()

    assert body["placed"] == 2
    assert [(u["name"], u["reason"]) for u in body["unplaced"]] == [(
        "Ravi",
        'Ravi wasn\'t placed: Priya is on this shift, and your rule says '
        '"Never put Priya and Ravi on the same shift".',
    )]
