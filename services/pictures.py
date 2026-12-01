"""Staff photos, restaurant logos and users' own photos.

An upload is checked and shrunk before it's stored, so the database only ever
holds small pictures: a photo becomes a 256 px square JPEG (cropped to the
middle), a logo fits inside 256 px and keeps its shape and transparency (PNG).
Each picture's time of change goes into its URL, so browsers can keep a copy
until it changes.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from db import models as db
from services.errors import TooLargeError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
SIZE = 256
MAX_PIXELS = 50_000_000  # refuse "decompression bombs" well before they hurt
NOT_A_PICTURE = "That file isn't a picture we can use. Try a JPG or PNG."


@dataclass(frozen=True)
class Picture:
    data: bytes
    content_type: str
    updated_at: datetime


def version(updated_at: datetime | None) -> str | None:
    """What goes in a picture's URL: changes whenever the picture does."""
    return None if updated_at is None else str(int(updated_at.timestamp() * 1000))


def shrink(data: bytes, kind: str) -> tuple[bytes, str]:
    """A small JPEG (photo) or PNG (logo) from an uploaded picture.

    Raises TooLargeError over 10 MB and ValueError for anything that isn't a
    picture Pillow can read (JPEG, PNG, WebP, GIF, ...).
    """
    if len(data) > MAX_UPLOAD_BYTES:
        raise TooLargeError("That picture is over 10 MB. Try a smaller one.")
    if not data:
        raise ValueError(NOT_A_PICTURE)
    try:
        with Image.open(BytesIO(data)) as probe:
            if probe.width * probe.height > MAX_PIXELS:
                raise ValueError("That picture is too big. Try a smaller one.")
            image = ImageOps.exif_transpose(probe)  # phone photos come in sideways
            image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError(NOT_A_PICTURE) from exc

    out = BytesIO()
    if kind == "logo":
        image = image.convert("RGBA")
        image.thumbnail((SIZE, SIZE), Image.Resampling.LANCZOS)
        image.save(out, "PNG", optimize=True)
        return out.getvalue(), "image/png"

    image = ImageOps.fit(image.convert("RGB"), (SIZE, SIZE), Image.Resampling.LANCZOS)
    image.save(out, "JPEG", quality=85, optimize=True)
    return out.getvalue(), "image/jpeg"


def _employee(session: Session, restaurant_id: int, employee_id: int) -> db.Employee:
    employee = session.scalar(
        select(db.Employee)
        .where(db.Employee.restaurant_id == restaurant_id, db.Employee.id == employee_id)
        .options(undefer(db.Employee.photo))
    )
    if employee is None:
        raise LookupError("That person no longer exists. Reload the page.")
    return employee


def _restaurant(session: Session, restaurant_id: int) -> db.Restaurant:
    restaurant = session.scalar(
        select(db.Restaurant)
        .where(db.Restaurant.id == restaurant_id)
        .options(undefer(db.Restaurant.logo))
    )
    if restaurant is None:
        raise LookupError("That restaurant no longer exists. Reload the page.")
    return restaurant


def _user(session: Session, user_id: int) -> db.User:
    user = session.scalar(
        select(db.User).where(db.User.id == user_id).options(undefer(db.User.photo))
    )
    if user is None:
        raise LookupError("Log in to continue.")
    return user


def _set(owner: object, prefix: str, data: bytes | None, content_type: str | None) -> None:
    setattr(owner, prefix, data)
    setattr(owner, f"{prefix}_type", content_type)
    setattr(owner, f"{prefix}_updated_at", None if data is None else datetime.now(UTC))


def _get(owner: object, prefix: str) -> Picture | None:
    data = getattr(owner, prefix)
    if data is None:
        return None
    return Picture(data, getattr(owner, f"{prefix}_type"), getattr(owner, f"{prefix}_updated_at"))


# Staff photos

def set_employee_photo(
    session: Session, restaurant_id: int, employee_id: int, upload: bytes
) -> datetime:
    employee = _employee(session, restaurant_id, employee_id)
    _set(employee, "photo", *shrink(upload, "photo"))
    session.flush()
    return employee.photo_updated_at


def remove_employee_photo(session: Session, restaurant_id: int, employee_id: int) -> None:
    _set(_employee(session, restaurant_id, employee_id), "photo", None, None)
    session.flush()


def employee_photo(session: Session, restaurant_id: int, employee_id: int) -> Picture | None:
    return _get(_employee(session, restaurant_id, employee_id), "photo")


# Restaurant logos

def set_logo(session: Session, restaurant_id: int, upload: bytes) -> datetime:
    restaurant = _restaurant(session, restaurant_id)
    _set(restaurant, "logo", *shrink(upload, "logo"))
    session.flush()
    return restaurant.logo_updated_at


def remove_logo(session: Session, restaurant_id: int) -> None:
    _set(_restaurant(session, restaurant_id), "logo", None, None)
    session.flush()


def logo(session: Session, restaurant_id: int) -> Picture | None:
    return _get(_restaurant(session, restaurant_id), "logo")


# A user's own photo

def set_user_photo(session: Session, user_id: int, upload: bytes) -> datetime:
    user = _user(session, user_id)
    _set(user, "photo", *shrink(upload, "photo"))
    session.flush()
    return user.photo_updated_at


def remove_user_photo(session: Session, user_id: int) -> None:
    _set(_user(session, user_id), "photo", None, None)
    session.flush()


def user_photo(session: Session, user_id: int) -> Picture | None:
    return _get(_user(session, user_id), "photo")
