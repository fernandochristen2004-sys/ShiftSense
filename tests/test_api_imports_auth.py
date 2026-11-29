"""Imports with real logins (REAL_AUTH): who may import, and per-person limits."""

import pytest
from fastapi.testclient import TestClient

from api.auth import login_attempts
from api.deps import get_session
from api.imports import get_schedule_reader
from api.main import app

REAL_AUTH = True
JPEG = b"\xff\xd8\xff\xe0" + b"photo" * 10
ANSWER = {"is_schedule": True, "rows": [
    {"day": "Mon", "start": "11:00", "end": "15:00", "label": "Lunch", "role": "cook",
     "count": 1, "names": [], "note": None},
]}


class FakeReader:
    name = "fake"

    def read(self, document, media_type, roles):
        return ANSWER


@pytest.fixture
def browser(db):
    def test_session():
        yield db

    app.dependency_overrides[get_session] = test_session
    app.dependency_overrides[get_schedule_reader] = lambda: FakeReader()
    login_attempts._failures.clear()
    yield lambda: TestClient(app)
    app.dependency_overrides.clear()


def _guest_demo(client) -> int:
    assert client.post("/auth/guest").status_code == 201
    response = client.post("/restaurants/demo")
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _upload(client, restaurant_id):
    return client.post(f"/restaurants/{restaurant_id}/imports", content=JPEG,
                       headers={"Content-Type": "application/octet-stream"})


def test_imports_need_a_login(browser):
    response = _upload(browser(), 1)

    assert response.status_code == 401


def test_a_guest_can_try_it_within_the_guest_limit(browser, monkeypatch):
    monkeypatch.setenv("SHIFTSENSE_GUEST_IMPORTS_PER_DAY", "2")
    guest = browser()
    demo = _guest_demo(guest)

    assert _upload(guest, demo).status_code == 200
    assert _upload(guest, demo).status_code == 200
    third = _upload(guest, demo)

    assert third.status_code == 429
    assert "Sign up for more" in third.json()["detail"]["message"]

    # Another guest has their own allowance.
    other = browser()
    assert _upload(other, _guest_demo(other)).status_code == 200


def test_nobody_can_import_into_someone_elses_restaurant(browser):
    owner = browser()
    demo = _guest_demo(owner)
    import_id = _upload(owner, demo).json()["import_id"]

    stranger = browser()
    _guest_demo(stranger)

    assert _upload(stranger, demo).status_code == 404
    save = stranger.post(f"/restaurants/{demo}/imports/{import_id}/save", json={
        "week_start": "2026-11-30",
        "shifts": [{"weekday": 0, "start_time": "11:00", "end_time": "15:00",
                    "requirements": [{"role": "cook", "count": 1}]}],
    })
    assert save.status_code == 404
