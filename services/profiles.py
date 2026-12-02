"""A manager's own details (My account): name, phones, emergency contact and so on.

Everything is optional. Changes come as a dict of only the fields that were
sent: a value sets the field, None clears it. Like the other services, these
never commit.
"""

import re
from dataclasses import dataclass
from datetime import date

from sqlalchemy.orm import Session

from db import models as db

TEXT_FIELDS = ("first_name", "last_name", "pronouns", "employee_number", "emergency_name")
PHONE_FIELDS = ("mobile", "home_phone", "emergency_phone")
FIELDS = (*TEXT_FIELDS, *PHONE_FIELDS, "birth_date", "language", "visible_to_team")
LANGUAGES = ("en",)
MAX_TEXT = 60
PHONE = re.compile(r"^\+?[0-9 ()\-]{4,25}$")
OLDEST = date(1900, 1, 1)

NAMES = {  # for messages
    "first_name": "First name", "last_name": "Last name", "pronouns": "Pronouns",
    "employee_number": "Employee number", "emergency_name": "Contact name",
    "mobile": "Mobile number", "home_phone": "Home number", "emergency_phone": "Contact number",
}


@dataclass(frozen=True)
class Profile:
    email: str | None
    first_name: str | None
    last_name: str | None
    mobile: str | None
    home_phone: str | None
    birth_date: date | None
    pronouns: str | None
    employee_number: str | None
    language: str
    emergency_name: str | None
    emergency_phone: str | None
    visible_to_team: bool


def profile(user: db.User) -> Profile:
    return Profile(
        email=user.email,
        **{field: getattr(user, field) for field in FIELDS},
    )


def full_name(user: db.User) -> str | None:
    """"Christen Fernando", or None when no name is set."""
    name = " ".join(part for part in (user.first_name, user.last_name) if part)
    return name or None


def update_profile(
    session: Session, user: db.User, changes: dict[str, object], today: date | None = None
) -> Profile:
    """Check every change first, then apply them all (or none)."""
    clean: dict[str, object] = {}
    for field, value in changes.items():
        if field not in FIELDS:
            raise ValueError(f"Unknown field {field}.")
        clean[field] = _check(field, value, today or date.today())
    for field, value in clean.items():
        setattr(user, field, value)
    session.flush()
    return profile(user)


def _check(field: str, value: object, today: date) -> object:
    if field == "visible_to_team":
        if not isinstance(value, bool):
            raise ValueError("Visible to team must be on or off.")
        return value
    if field == "language":
        if value not in LANGUAGES:
            raise ValueError("Pick a language from the list.")
        return value
    if field == "birth_date":
        if value is None:
            return None
        if not isinstance(value, date) or not OLDEST <= value <= today:
            raise ValueError("Enter a real birth date.")
        return value

    if value is None:
        return None
    text = " ".join(str(value).split())
    if not text:
        return None
    if field in PHONE_FIELDS:
        if not PHONE.match(text) or sum(ch.isdigit() for ch in text) < 4:
            raise ValueError(f"{NAMES[field]}: use digits, like +94 77 123 4567.")
        return text
    if len(text) > MAX_TEXT:
        raise ValueError(f"{NAMES[field]}: at most {MAX_TEXT} characters.")
    return text
