"""A restaurant's settings and rules: its name, timezone and roles, and the
restaurant-wide scheduling rules the engine follows.

Like the other services, these never commit.
"""

import re
from dataclasses import dataclass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from db import models as db
from services.errors import ConflictError
from services.loading import load_restaurant
from services.staff import clean_name, skill_ids

MAX_REST_HOURS = 24
MAX_SPAN_HOURS = 16


# Name, timezone and roles

@dataclass(frozen=True)
class Role:
    id: int
    name: str
    in_use: bool  # someone has it, or a shift or schedule needs it: can't be deleted


@dataclass(frozen=True)
class RestaurantSettings:
    restaurant: db.Restaurant
    timezone_locked: bool  # shifts exist; changing the zone would move them
    roles: list[Role]


def restaurant_settings(session: Session, restaurant_id: int) -> RestaurantSettings:
    restaurant = load_restaurant(session, restaurant_id)
    skills = session.scalars(
        select(db.Skill).where(db.Skill.restaurant_id == restaurant_id).order_by(db.Skill.name)
    )
    return RestaurantSettings(
        restaurant=restaurant,
        timezone_locked=_has_shifts(session, restaurant_id),
        roles=[Role(s.id, s.name, _role_in_use(session, restaurant_id, s.id)) for s in skills],
    )


UNSET = object()  # "not sent", as opposed to None ("clear it")


def update_restaurant(
    session: Session,
    restaurant_id: int,
    name: str | None = None,
    timezone: str | None = None,
    country: object = UNSET,
) -> db.Restaurant:
    """Rename the restaurant, or change its timezone while it has no shifts yet.

    Shifts are stored as exact moments, so once there are any a new timezone
    would quietly move every one of them; that's refused instead.
    """
    restaurant = load_restaurant(session, restaurant_id)
    if name is not None:
        name = " ".join(name.split())
        if not name:
            raise ValueError("Give the restaurant a name.")
        restaurant.name = name
    if timezone is not None and timezone != restaurant.timezone:
        try:
            ZoneInfo(timezone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(
                f"Unknown timezone {timezone!r}. Use a name like Asia/Colombo."
            ) from exc
        if _has_shifts(session, restaurant_id):
            raise ConflictError(
                "The timezone can't change once there are shifts: their times would move."
            )
        restaurant.timezone = timezone
    if country is not UNSET:
        if country is not None and not (
            isinstance(country, str) and re.fullmatch(r"[A-Z]{2}", country)
        ):
            raise ValueError("Pick a country from the list.")
        restaurant.country = country
    session.flush()
    return restaurant


def rename_role(session: Session, restaurant_id: int, role_id: int, name: str) -> db.Skill:
    """Rename a role. Everyone and every shift with it keeps it, under the new name."""
    skill = _skill(session, restaurant_id, role_id)
    name = clean_name(name, "Role name")
    if name != skill.name and skill_ids(session, restaurant_id, [name]):
        raise ConflictError(f'The role "{name}" already exists.')
    skill.name = name
    session.flush()
    return skill


def delete_role(session: Session, restaurant_id: int, role_id: int) -> None:
    """Delete a role nobody has and nothing needs. A used one is kept (409)."""
    skill = _skill(session, restaurant_id, role_id)
    if _role_in_use(session, restaurant_id, skill.id):
        raise ConflictError(
            f'"{skill.name}" is still used by staff or shifts. Remove it from them first.'
        )
    session.delete(skill)
    session.flush()


def _skill(session: Session, restaurant_id: int, role_id: int) -> db.Skill:
    load_restaurant(session, restaurant_id)
    skill = session.get(db.Skill, role_id)
    if skill is None or skill.restaurant_id != restaurant_id:
        raise LookupError("That role no longer exists. Reload the page.")
    return skill


def _role_in_use(session: Session, restaurant_id: int, skill_id: int) -> bool:
    """Any row anywhere that points at this role (found from the models, so new
    tables are covered automatically)."""
    for table in db.Base.metadata.sorted_tables:
        if table.name == "skills" or "skill_id" not in table.c:
            continue
        query = select(exists().where(table.c.skill_id == skill_id))
        if "restaurant_id" in table.c:
            query = select(exists().where(
                table.c.skill_id == skill_id, table.c.restaurant_id == restaurant_id
            ))
        if session.scalar(query):
            return True
    return False


def _has_shifts(session: Session, restaurant_id: int) -> bool:
    return bool(session.scalar(select(exists().where(db.Shift.restaurant_id == restaurant_id))))


# Rules

@dataclass(frozen=True)
class Rules:
    """The restaurant-wide rules, in the units a manager thinks in."""

    rest_enabled: bool
    rest_hours: int
    split_shifts: bool
    split_break_hours: float
    split_span_hours: float
    fair_hours: bool
    allow_empty_seats: bool
    default_max_hours: int = 40  # weekly hours new people start with


def get_rules(session: Session, restaurant_id: int) -> Rules:
    policy = _policy(session, restaurant_id)
    return Rules(
        rest_enabled=policy.enforce_minimum_rest,
        rest_hours=policy.minimum_rest_minutes // 60,
        split_shifts=policy.allow_split_shifts,
        split_break_hours=policy.split_shift_min_break_minutes / 60,
        split_span_hours=policy.max_split_span_minutes / 60,
        fair_hours=policy.fairness_enabled,
        allow_empty_seats=policy.allow_partial_coverage,
        default_max_hours=policy.default_max_hours,
    )


def update_rules(session: Session, restaurant_id: int, rules: Rules) -> Rules:
    """Save the rules. They apply to every week built, repaired or filled from now on;
    published weeks aren't changed."""
    if not 0 <= rules.rest_hours <= MAX_REST_HOURS:
        raise ValueError(f"Rest between shifts must be 0 to {MAX_REST_HOURS} hours.")
    if rules.rest_enabled and rules.rest_hours == 0:
        raise ValueError("Set how many hours of rest, or turn the rest rule off.")
    if not 1 <= rules.default_max_hours <= 168:
        raise ValueError("Default weekly hours must be 1 to 168.")
    break_minutes = round(rules.split_break_hours * 60)
    span_minutes = round(rules.split_span_hours * 60)
    if break_minutes < 30:
        raise ValueError("The break in a split shift must be at least 30 minutes.")
    if span_minutes > MAX_SPAN_HOURS * 60:
        raise ValueError(f"A split day can span at most {MAX_SPAN_HOURS} hours.")
    if span_minutes <= break_minutes:
        raise ValueError("A split day must span longer than its break.")
    if rules.rest_enabled and rules.split_shifts and break_minutes >= rules.rest_hours * 60:
        raise ValueError(
            "The split break must be shorter than the rest between shifts."
        )

    policy = _policy(session, restaurant_id)
    policy.enforce_minimum_rest = rules.rest_enabled
    policy.minimum_rest_minutes = rules.rest_hours * 60
    policy.allow_split_shifts = rules.split_shifts
    policy.split_shift_min_break_minutes = break_minutes
    policy.max_split_span_minutes = span_minutes
    policy.fairness_enabled = rules.fair_hours
    policy.allow_partial_coverage = rules.allow_empty_seats
    policy.default_max_hours = rules.default_max_hours
    session.flush()
    return get_rules(session, restaurant_id)


def _policy(session: Session, restaurant_id: int) -> db.SchedulingPolicy:
    load_restaurant(session, restaurant_id)
    policy = session.get(db.SchedulingPolicy, restaurant_id)
    if policy is None:  # restaurants made before policies existed get the defaults
        policy = db.SchedulingPolicy(restaurant_id=restaurant_id)
        session.add(policy)
        session.flush()
        session.refresh(policy)
    return policy


# Templates

def rename_template(
    session: Session, restaurant_id: int, template_id: int, name: str
) -> db.ShiftTemplate:
    load_restaurant(session, restaurant_id)
    template = session.get(db.ShiftTemplate, template_id)
    if template is None or template.restaurant_id != restaurant_id:
        raise LookupError("That template no longer exists. Reload the page.")
    name = " ".join(name.split())
    if not name:
        raise ValueError("Give the template a name.")
    if name != template.name and session.scalar(select(db.ShiftTemplate.id).where(
        db.ShiftTemplate.restaurant_id == restaurant_id, db.ShiftTemplate.name == name,
    )):
        raise ConflictError(f'There\'s already a template called "{name}".')
    template.name = name
    session.flush()
    return template
