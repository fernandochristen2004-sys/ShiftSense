"""Importing a week of shifts from a photo or PDF of an existing schedule.

Two steps, so a person always checks the AI's reading before anything is saved:

1. read_schedule_file: check the file, count it against the daily limits, ask
   the AI (services.ai_reading) to read it, and turn its answer into rows a
   person can review. Each row is one role in one shift. Anything missing or
   doubtful is flagged in the row's problems; nothing is guessed. Nothing is
   saved except a record that an import happened (for the limits).

2. save_import: after review, create any new roles and staff, then the
   week's shifts, all in one go. Like copying a week or using a template, it
   only fills an empty week, so nothing is doubled.

Names on the schedule only set how many people a role needs and point out new
staff; who works which shift is still chosen by the solver.

Like the other services, these never commit.
"""

import os
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from db import models as db
from services.ai_reading import DAYS, ScheduleReader, configured_reader
from services.availability import replace_weekly
from services.settings import get_rules
from services.errors import ConflictError, LimitReachedError, TooLargeError
from services.loading import load_restaurant
from services.placing import Placement, Wanted, place_people
from services.staff import clean_name, create_employee, create_skill, list_skills, list_staff
from services.week_plans import PlannedShift, apply_plan

MAX_BYTES = 10 * 1024 * 1024
MAX_PDF_PAGES = 5
MAX_ROWS = 200


def _limit(name: str, default: int) -> int:
    try:
        return max(0, int(os.environ.get(name, default)))
    except ValueError:
        return default


def limits() -> dict[str, int]:
    """Imports allowed in 24 hours. Settings, so a server can change them."""
    return {
        "account": _limit("SHIFTSENSE_IMPORTS_PER_DAY", 10),
        "guest": _limit("SHIFTSENSE_GUEST_IMPORTS_PER_DAY", 3),
        "site": _limit("SHIFTSENSE_SITE_IMPORTS_PER_DAY", 200),
    }


# What a person reviews

@dataclass(frozen=True)
class ImportedRow:
    """One role in one shift, as read. None = couldn't be read."""

    day: int | None  # 0 = Monday
    start: time | None
    end: time | None
    label: str | None
    role: str | None  # one of the restaurant's roles, or None
    role_written: str | None  # the role as the document wrote it
    count: int | None
    names: tuple[str, ...] = ()
    problems: tuple[str, ...] = ()


@dataclass(frozen=True)
class NewPerson:
    """A name on the schedule that isn't on the staff list."""

    name: str
    roles: tuple[str, ...]  # roles they were written down for


@dataclass(frozen=True)
class ImportReading:
    import_id: int
    file_name: str
    rows: list[ImportedRow]
    new_people: list[NewPerson] = field(default_factory=list)
    new_roles: list[str] = field(default_factory=list)  # roles written that don't exist yet


# Step 1: reading

def file_type(data: bytes) -> str:
    """The upload's media type from its first bytes. Its name or label can't be trusted."""
    if not data:
        raise ValueError("The file is empty.")
    if len(data) > MAX_BYTES:
        raise TooLargeError("That file is over 10 MB. Try a smaller photo or fewer pages.")
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"%PDF-"):
        if pdf_pages(data) > MAX_PDF_PAGES:
            raise ValueError(f"That PDF has more than {MAX_PDF_PAGES} pages. Upload just the schedule pages.")
        return "application/pdf"
    raise ValueError("Upload a photo (JPG, PNG or WebP) or a PDF.")


def pdf_pages(data: bytes) -> int:
    """Pages in a PDF, counted from its page objects (good enough for a limit)."""
    return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", data))


def read_schedule_file(
    session: Session,
    restaurant_id: int,
    *,
    user_id: int | None,
    is_guest: bool,
    file_name: str,
    data: bytes,
    reader: ScheduleReader | None = None,
    now: datetime | None = None,
) -> ImportReading:
    """Check the file and the limits, have the AI read it, and return rows to review.

    The import is recorded first, so a failed reading still counts toward the
    limits (it used the AI all the same). Raises ValueError for a bad file or
    an unreadable schedule, LimitReachedError when a limit is used up, and
    UnavailableError when the AI can't be reached.
    """
    load_restaurant(session, restaurant_id)
    media_type = file_type(data)
    file_name = (file_name or "upload").strip()[:120] or "upload"
    _check_limits(session, user_id, is_guest, now or datetime.now(timezone.utc))
    reader = reader or configured_reader()

    record = db.ScheduleImport(
        restaurant_id=restaurant_id, user_id=user_id, file_name=file_name, status="reading"
    )
    session.add(record)
    session.flush()

    roles = [skill.name for skill in list_skills(session, restaurant_id)]
    staff = [member.employee.display_name for member in list_staff(session, restaurant_id)]
    try:
        raw = reader.read(data, media_type, roles)
        rows, new_people, new_roles = interpret(raw, roles, staff)
    except Exception:
        record.status = "failed"
        session.flush()
        raise

    record.status = "read"
    record.rows_found = len(rows)
    session.flush()
    return ImportReading(record.id, file_name, rows, new_people, new_roles)


def _check_limits(session: Session, user_id: int | None, is_guest: bool, now: datetime) -> None:
    since = now - timedelta(days=1)
    allowed = limits()

    site = session.scalar(
        select(func.count()).select_from(db.ScheduleImport)
        .where(db.ScheduleImport.created_at >= since)
    )
    if site >= allowed["site"]:
        raise LimitReachedError(
            "ShiftSense has read as many schedules as it can today. Try again tomorrow."
        )

    if user_id is None:  # scripts and tests without an account
        return
    mine = session.scalar(
        select(func.count()).select_from(db.ScheduleImport)
        .where(db.ScheduleImport.user_id == user_id, db.ScheduleImport.created_at >= since)
    )
    if is_guest and mine >= allowed["guest"]:
        raise LimitReachedError(
            f"The demo can read {allowed['guest']} schedules a day. "
            "Sign up for more, or try again tomorrow."
        )
    if not is_guest and mine >= allowed["account"]:
        raise LimitReachedError(
            f"You can import {allowed['account']} schedules a day. Try again tomorrow."
        )


# Turning the AI's answer into rows

def interpret(
    raw: object, roles: list[str], staff: list[str]
) -> tuple[list[ImportedRow], list[NewPerson], list[str]]:
    """The AI's JSON to checked rows. Wrong types count as unreadable, never as errors."""
    if not isinstance(raw, dict):
        raw = {}
    items = raw.get("rows") if isinstance(raw.get("rows"), list) else []
    if not items:
        if raw.get("is_schedule") is False:
            raise ValueError(
                "This doesn't look like a staff schedule. Try a clearer photo or another file."
            )
        raise ValueError("No shifts could be read from this file. Try a clearer photo.")

    rows = [_row(item, roles) for item in items[:MAX_ROWS] if isinstance(item, dict)]
    rows = [row for row in rows if _has_content(row)]
    if not rows:
        raise ValueError("No shifts could be read from this file. Try a clearer photo.")
    return rows, _new_people(rows, staff), _new_roles(rows)


def _row(item: dict, roles: list[str]) -> ImportedRow:
    problems = []

    day = _day(item.get("day"))
    if day is None:
        problems.append("Day unreadable.")
    start, end = _time(item.get("start")), _time(item.get("end"))
    if start is None:
        problems.append("Start time unreadable.")
    if end is None:
        problems.append("End time unreadable.")
    if start is not None and start == end:
        problems.append("Start and end are the same.")

    written = _text(item.get("role"), 40)
    role = match_role(written, roles) if written else None
    if role is None:
        problems.append(f'"{written}" isn\'t one of your roles.' if written else "Role unreadable.")

    names = tuple(dict.fromkeys(  # keep order, drop repeats
        name for name in (_text(n, 80) for n in _list(item.get("names"))) if name
    ))
    count = _int(item.get("count"))
    if count is None and names:
        count = len(names)
    if count is None or not 1 <= count <= 50:
        count = None
        problems.append("How many people is unclear.")
    elif names and len(names) > count:
        problems.append(f"{len(names)} names written, but {count} needed.")

    note = _text(item.get("note"), 200)
    if note and not _only_about_midnight(note, start, end) and not _only_about_role_name(note):
        problems.append(note if note.endswith(".") else note + ".")

    return ImportedRow(
        day=day,
        start=start,
        end=end,
        label=_text(item.get("label"), 60),
        role=role,
        role_written=written,
        count=count,
        names=names,
        problems=tuple(problems),
    )


DOUBT_WORDS = ("unclear", "unreadable", "smudge", "guess", "not sure", "maybe", "might",
               "illegible", "can't", "cannot", "?", "possibly", "unsure", "ambiguous")


def _only_about_role_name(note: str) -> bool:
    """A note that just says how a role was written ("Bar" for bartender, "dish" isn't
    in the list). Nothing to check: a match is shown as the chosen role, and a role that
    isn't one of the restaurant's gets its own "new role" message anyway.
    """
    words = note.lower()
    about_name = any(w in words for w in ("mapped", "listed as", "written as", "labelled",
                                          "labeled", "interpreted as", "matched", "means",
                                          "called", "not in", "not one of", "predefined",
                                          "new role"))
    return about_name and not any(w in words for w in DOUBT_WORDS)


def _only_about_midnight(note: str, start: time | None, end: time | None) -> bool:
    """A note that just says a clearly read shift runs past midnight: nothing to check.

    The AI is asked not to write these, but sometimes does; an overnight shift
    is normal (an end earlier than the start is the next day).
    """
    if start is None or end is None or end >= start:
        return False
    words = note.lower()
    about_midnight = any(w in words for w in ("midnight", "overnight", "next day", "spans"))
    return about_midnight and not any(w in words for w in DOUBT_WORDS)


def _has_content(row: ImportedRow) -> bool:
    """Anything readable at all. A row with nothing is dropped; a partial one is flagged."""
    readable = (row.day, row.start, row.end, row.role_written, row.label)
    return any(value is not None for value in readable) or bool(row.names)


def match_role(written: str, roles: list[str]) -> str | None:
    """A written role to one of the restaurant's roles: same word, any case or plural."""
    wanted = " ".join(written.lower().split())
    forms = {wanted, wanted.removesuffix("s"), wanted.removesuffix("es")}
    for role in roles:
        if role in forms or role + "s" == wanted:
            return role
    return None


def match_person(name: str, staff: list[str]) -> str | None:
    """A written name to a staff member: the whole name, or a first name only they have."""
    wanted = " ".join(name.lower().split())
    for person in staff:
        if person.lower() == wanted:
            return person
    first = [person for person in staff if person.lower().split()[0] == wanted]
    return first[0] if len(first) == 1 else None


def _new_people(rows: list[ImportedRow], staff: list[str]) -> list[NewPerson]:
    found: dict[str, list[str]] = {}
    for row in rows:
        role = row.role or (row.role_written or "").lower() or None
        for name in row.names:
            if match_person(name, staff) is None:
                key = next((k for k in found if k.lower() == name.lower()), name)
                roles = found.setdefault(key, [])
                if role and role not in roles:
                    roles.append(role)
    return [NewPerson(name, tuple(roles)) for name, roles in found.items()]


def _new_roles(rows: list[ImportedRow]) -> list[str]:
    written = [row.role_written.lower() for row in rows if row.role is None and row.role_written]
    return list(dict.fromkeys(" ".join(r.split()) for r in written))


def _day(value: object) -> int | None:
    if not isinstance(value, str):
        return None
    short = value.strip()[:3].title()
    return DAYS.index(short) if short in DAYS else None


def _time(value: object) -> time | None:
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*", value)
    if not match:
        return None
    hour, minute = int(match[1]), int(match[2])
    if hour == 24 and minute == 0:
        return time(0, 0)
    return time(hour, minute) if hour < 24 and minute < 60 else None


def _int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _text(value: object, limit: int) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = " ".join(value.split())[:limit]
    return cleaned or None


def _list(value: object) -> list:
    return value if isinstance(value, list) else []


# Step 2: saving what the person checked

# Every day, all day (a start equal to the end is 24 hours).
ANY_TIME = [(weekday, time(0, 0), time(0, 0)) for weekday in range(7)]

@dataclass(frozen=True)
class NewStaff:
    name: str
    roles: tuple[str, ...]
    max_hours: int | None = None  # None: the restaurant's default weekly hours


@dataclass(frozen=True)
class SavedImport:
    shifts: list[db.Shift]
    roles_added: list[str]
    staff_added: list[str]
    placement: Placement


def save_import(
    session: Session,
    restaurant_id: int,
    import_id: int,
    *,
    week_start: date,
    shifts: list[PlannedShift],
    new_roles: list[str] = (),
    new_staff: list[NewStaff] = (),
    people: list[dict[str, tuple[str, ...]]] | None = None,
) -> SavedImport:
    """Create the new roles, then the new staff, then the week's shifts, then place people.

    `people` lines up with `shifts`: for each shift, the names written for
    each role. They're placed as a draft schedule wherever the rules allow
    (services.placing); the rest stay empty, with reasons.

    The import must be this restaurant's and not saved yet. The week must have
    no shifts (409 otherwise), the same rule as copying a week.

    New staff start as available any time (every day, all day), the default
    scheduling apps use: the file already shows them working, and they can say
    when they can't on the Team page. People already on the staff list keep
    the hours they have.
    """
    if not shifts:
        raise ValueError("There are no shifts to save. Add at least one row.")
    record = session.get(db.ScheduleImport, import_id)
    if record is None or record.restaurant_id != restaurant_id:
        raise LookupError("That upload no longer exists. Reload the page.")
    if record.status == "saved":
        raise ConflictError("This import has already been saved.")
    if record.status != "read":
        raise ConflictError("This import wasn't read, so there's nothing to save.")

    # All or nothing: if any part fails (an unknown role, a full week), the
    # roles and staff made before it are undone too.
    with session.begin_nested():
        existing = {skill.name for skill in list_skills(session, restaurant_id)}
        roles_added = []
        for name in new_roles:
            name = clean_name(name, "Role name")
            if name not in existing:
                create_skill(session, restaurant_id, name)
                existing.add(name)
                roles_added.append(name)

        staff_names = {m.employee.display_name.lower() for m in list_staff(session, restaurant_id)}
        staff_added = []
        default_hours = get_rules(session, restaurant_id).default_max_hours
        for person in new_staff:
            name = " ".join(person.name.split())
            if not name:
                raise ValueError("A new staff member needs a name.")
            if name.lower() in staff_names:
                continue  # already there: don't make a second one
            member = create_employee(
                session,
                restaurant_id,
                display_name=name,
                max_hours=default_hours if person.max_hours is None else person.max_hours,
                skills=list(person.roles),
            )
            replace_weekly(session, restaurant_id, member.employee.id, ANY_TIME)
            staff_names.add(name.lower())
            staff_added.append(name)

        created = apply_plan(session, restaurant_id, week_start, shifts, source="The import")
        wanted = [
            Wanted(shift.id, role, tuple(names))
            for shift, roles in zip(created, people or [])
            for role, names in roles.items()
            if names
        ]
        placement = place_people(session, restaurant_id, week_start, wanted)
        record.status = "saved"
        session.flush()
    return SavedImport(created, roles_added, staff_added, placement)

