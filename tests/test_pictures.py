"""Staff photos, restaurant logos and your own photo: shrinking, storing, serving."""

from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from api.auth import login_attempts
from api.deps import get_session
from api.main import app
from services.errors import TooLargeError
from services.pictures import MAX_UPLOAD_BYTES, shrink

REAL_AUTH = True
PASSWORD = "correct horse"


def _picture(size=(800, 600), mode="RGB", fmt="PNG", color=(200, 80, 40)) -> bytes:
    out = BytesIO()
    Image.new(mode, size, color).save(out, fmt)
    return out.getvalue()


def _opened(data: bytes) -> Image.Image:
    return Image.open(BytesIO(data))


# Shrinking (no database)

def test_a_photo_becomes_a_small_square_jpeg():
    data, content_type = shrink(_picture((1200, 800)), "photo")

    assert content_type == "image/jpeg"
    image = _opened(data)
    assert (image.format, image.size) == ("JPEG", (256, 256))


def test_a_logo_keeps_its_shape_and_transparency():
    data, content_type = shrink(_picture((1000, 500), "RGBA", color=(0, 0, 0, 0)), "logo")

    assert content_type == "image/png"
    image = _opened(data)
    assert image.size == (256, 128)
    assert image.mode == "RGBA" and image.getpixel((5, 5))[3] == 0


def test_a_small_logo_is_not_blown_up():
    data, _ = shrink(_picture((64, 64)), "logo")

    assert _opened(data).size == (64, 64)


def test_webp_and_jpeg_uploads_are_read():
    for fmt in ("WEBP", "JPEG"):
        data, content_type = shrink(_picture(fmt=fmt), "photo")
        assert content_type == "image/jpeg" and _opened(data).size == (256, 256)


def test_a_sideways_phone_photo_is_turned_upright():
    image = Image.new("RGB", (400, 200), (10, 10, 10))
    exif = image.getexif()
    exif[0x0112] = 6  # "rotate 90°", as phones write it
    out = BytesIO()
    image.save(out, "JPEG", exif=exif)

    data, _ = shrink(out.getvalue(), "logo")

    assert _opened(data).size == (128, 256)  # upright: taller than wide


@pytest.mark.parametrize("junk", [b"", b"not a picture", b"%PDF-1.7 ..."])
def test_anything_that_is_not_a_picture_is_refused(junk):
    with pytest.raises(ValueError, match="isn't a picture"):
        shrink(junk, "photo")


def test_uploads_over_10_mb_are_refused():
    with pytest.raises(TooLargeError):
        shrink(b"x" * (MAX_UPLOAD_BYTES + 1), "photo")


# Through the API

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
        "name": "Spice Garden", "timezone": "Asia/Colombo", "roles": ["cook"],
    })
    assert created.status_code == 201, created.text
    return client, f"/restaurants/{created.json()['id']}"


def _add_person(client, base, name="Jade"):
    response = client.post(base + "/employees", json={
        "display_name": name, "max_hours": 40, "skills": ["cook"],
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _put(client, url, data):
    return client.put(url, content=data, headers={"Content-Type": "application/octet-stream"})


def test_a_staff_photo_is_uploaded_shown_and_removed(browser):
    client, base = _owner(browser)
    person = _add_person(client, base)
    url = f"{base}/employees/{person}/photo"
    assert client.get(url).status_code == 404
    assert client.get(f"{base}/employees/{person}").json()["photo_version"] is None

    saved = _put(client, url, _picture((900, 900), fmt="JPEG"))

    assert saved.status_code == 200, saved.text
    version = saved.json()["version"]
    assert client.get(f"{base}/employees/{person}").json()["photo_version"] == version
    assert [e["photo_version"] for e in client.get(f"{base}/employees").json()] == [version]
    shown = client.get(f"{url}?v={version}")
    assert shown.status_code == 200
    assert shown.headers["content-type"] == "image/jpeg"
    assert "immutable" in shown.headers["cache-control"]
    assert _opened(shown.content).size == (256, 256)

    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
    assert client.get(f"{base}/employees/{person}").json()["photo_version"] is None


def test_a_new_photo_gets_a_new_version(browser):
    client, base = _owner(browser)
    url = f"{base}/employees/{_add_person(client, base)}/photo"

    first = _put(client, url, _picture(color=(255, 0, 0))).json()["version"]
    second = _put(client, url, _picture(color=(0, 0, 255))).json()["version"]

    assert first != second


def test_an_unchanged_picture_is_not_sent_again(browser):
    client, base = _owner(browser)
    url = f"{base}/logo"
    _put(client, url, _picture())
    tag = client.get(url).headers["etag"]

    again = client.get(url, headers={"If-None-Match": tag})

    assert again.status_code == 304 and again.content == b""


def test_the_logo_shows_in_settings_and_the_restaurant_list(browser):
    client, base = _owner(browser)

    version = _put(client, base + "/logo", _picture((600, 200))).json()["version"]

    assert client.get(base + "/settings").json()["logo_version"] == version
    assert [r["logo_version"] for r in client.get("/restaurants").json()] == [version]
    logo = client.get(base + "/logo")
    assert logo.headers["content-type"] == "image/png"
    assert _opened(logo.content).size == (256, 85)

    assert client.delete(base + "/logo").status_code == 204
    assert client.get(base + "/settings").json()["logo_version"] is None


def test_not_a_picture_is_refused_with_a_message(browser):
    client, base = _owner(browser)

    response = _put(client, base + "/logo", b"hello")

    assert response.status_code == 422
    assert response.json()["detail"]["message"] == (
        "That file isn't a picture we can use. Try a JPG or PNG."
    )


def test_a_picture_over_10_mb_is_refused(browser):
    client, base = _owner(browser)

    response = _put(client, base + "/logo", b"x" * (MAX_UPLOAD_BYTES + 1))

    assert response.status_code == 413
    assert response.json()["detail"]["code"] == "too_large"


def test_someone_from_another_restaurant_is_not_found(browser):
    client, base = _owner(browser)

    response = _put(client, f"{base}/employees/999999/photo", _picture())

    assert response.status_code == 404


def test_other_restaurants_pictures_are_private(browser):
    owner, base = _owner(browser)
    _put(owner, base + "/logo", _picture())
    stranger, _ = _owner(browser, "stranger@example.com")

    assert stranger.get(base + "/logo").status_code == 404
    assert _put(stranger, base + "/logo", _picture()).status_code == 404


def test_your_own_photo(browser):
    client, _ = _owner(browser)
    assert client.get("/auth/me").json()["photo_version"] is None

    version = _put(client, "/auth/me/photo", _picture()).json()["version"]

    assert client.get("/auth/me").json()["photo_version"] == version
    assert client.get("/auth/me/photo").headers["content-type"] == "image/jpeg"
    assert client.delete("/auth/me/photo").status_code == 204
    assert client.get("/auth/me/photo").status_code == 404


def test_your_photo_needs_a_login(browser):
    client = browser()

    assert _put(client, "/auth/me/photo", _picture()).status_code == 401
    assert client.get("/auth/me/photo").status_code == 401
