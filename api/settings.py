"""A restaurant's settings and rules: name, timezone, roles, the restaurant-wide
scheduling rules, the manager's own rules, and renaming templates.

Error codes are listed in api/errors.py.
"""

from datetime import date

from fastapi import APIRouter, Depends, Response, status
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from api.auth import require_restaurant_access
from api.deps import get_session
from api.errors import service_errors
from api.schemas import ApiModel
from api.shift_schemas import TemplateOut
from api.staff_schemas import SkillIn
from api.stored_schemas import RestaurantOut
from db import models as db
from services.custom_rules import (
    RuleSpec,
    create_rule,
    delete_rule,
    list_rules,
    update_rule,
    upcoming_clashes,
)
from services.pictures import version
from services.settings import (
    Rules,
    delete_role,
    get_rules,
    rename_role,
    rename_template,
    restaurant_settings,
    update_restaurant,
    update_rules,
)

router = APIRouter(
    prefix="/restaurants",
    tags=["settings"],
    dependencies=[Depends(require_restaurant_access)],  # members only
)


class RoleOut(ApiModel):
    id: int
    name: str
    in_use: bool = Field(description="Someone has it or a shift needs it, so it can't be deleted")


class SettingsOut(ApiModel):
    name: str
    timezone: str
    timezone_locked: bool = Field(description="Shifts exist, so the timezone can't change")
    roles: list[RoleOut]
    country: str | None = Field(default=None, description="ISO 3166 code, e.g. LK")
    logo_version: str | None = Field(default=None, description="Changes when the picture does; null = none")


class RestaurantUpdate(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    timezone: str | None = Field(default=None, description="Only while there are no shifts")
    country: str | None = Field(default=None, max_length=2, description="ISO 3166 code; null clears")


class RulesBody(ApiModel):
    rest_enabled: bool = Field(description="Require rest between one shift and the next")
    rest_hours: int = Field(ge=0, le=24)
    split_shifts: bool = Field(description="Allow two shifts in a day with a break between")
    split_break_hours: float = Field(gt=0, le=16, description="Shortest break in a split")
    split_span_hours: float = Field(gt=0, le=16, description="Longest first-start to last-end")
    fair_hours: bool = Field(description="Share hours evenly")
    allow_empty_seats: bool = Field(description="Leave a seat empty when nobody fits")
    default_max_hours: int = Field(
        default=40, ge=1, le=168, description="Weekly hours new people start with"
    )


class TemplateRename(ApiModel):
    name: str = Field(min_length=1, max_length=80)


def _settings_out(session: Session, restaurant_id: int) -> SettingsOut:
    found = restaurant_settings(session, restaurant_id)
    return SettingsOut(
        name=found.restaurant.name,
        timezone=found.restaurant.timezone,
        timezone_locked=found.timezone_locked,
        roles=[RoleOut(id=r.id, name=r.name, in_use=r.in_use) for r in found.roles],
        country=found.restaurant.country,
        logo_version=version(found.restaurant.logo_updated_at),
    )


@router.get("/{restaurant_id}/settings", response_model=SettingsOut)
def get_settings(restaurant_id: int, session: Session = Depends(get_session)) -> SettingsOut:
    """Name, timezone and roles, with what can still change."""
    with service_errors():
        return _settings_out(session, restaurant_id)


@router.patch("/{restaurant_id}", response_model=RestaurantOut)
def change_restaurant(
    restaurant_id: int, request: RestaurantUpdate, session: Session = Depends(get_session)
) -> RestaurantOut:
    """Rename the restaurant, or change its timezone before any shifts exist."""
    with service_errors():
        extra = {"country": request.country} if "country" in request.model_fields_set else {}
        restaurant = update_restaurant(
            session, restaurant_id, request.name, request.timezone, **extra
        )
        session.commit()
        return RestaurantOut(
            id=restaurant.id, name=restaurant.name, timezone=restaurant.timezone,
            is_demo=restaurant.is_demo, logo_version=version(restaurant.logo_updated_at),
        )


@router.patch("/{restaurant_id}/skills/{role_id}", response_model=RoleOut)
def change_role(
    restaurant_id: int, role_id: int, request: SkillIn, session: Session = Depends(get_session)
) -> RoleOut:
    """Rename a role. Staff and shifts keep it under the new name."""
    with service_errors():
        skill = rename_role(session, restaurant_id, role_id, request.name)
        session.commit()
        found = next(r for r in restaurant_settings(session, restaurant_id).roles
                     if r.id == skill.id)
        return RoleOut(id=found.id, name=found.name, in_use=found.in_use)


@router.delete("/{restaurant_id}/skills/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_role(
    restaurant_id: int, role_id: int, session: Session = Depends(get_session)
) -> Response:
    """Delete a role nobody has and no shift needs (409 otherwise)."""
    with service_errors():
        delete_role(session, restaurant_id, role_id)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{restaurant_id}/rules", response_model=RulesBody)
def read_rules(restaurant_id: int, session: Session = Depends(get_session)) -> RulesBody:
    """The restaurant-wide rules every week is built, repaired and filled by."""
    with service_errors():
        return RulesBody(**get_rules(session, restaurant_id).__dict__)


@router.put("/{restaurant_id}/rules", response_model=RulesBody)
def save_rules(
    restaurant_id: int, request: RulesBody, session: Session = Depends(get_session)
) -> RulesBody:
    """Change the rules. They apply from the next build, repair or fill; published
    weeks stay as they are."""
    with service_errors():
        rules = update_rules(session, restaurant_id, Rules(**request.model_dump()))
        session.commit()
        return RulesBody(**rules.__dict__)


@router.patch("/{restaurant_id}/templates/{template_id}", response_model=TemplateOut)
def change_template(
    restaurant_id: int, template_id: int, request: TemplateRename,
    session: Session = Depends(get_session),
) -> TemplateOut:
    """Rename a template."""
    with service_errors():
        template = rename_template(session, restaurant_id, template_id, request.name)
        session.commit()
        return TemplateOut(
            id=template.id, name=template.name, shift_count=len(template.shifts),
            created_at=template.created_at,
        )


# The manager's own rules

class CustomRuleIn(ApiModel):
    kind: str = Field(description="never_together, max_shifts, max_consecutive_days, max_days_per_week")
    employee_id: int | None = Field(default=None, description="Null means everyone")
    other_employee_id: int | None = Field(default=None, description="never_together only")
    label: str | None = Field(default=None, max_length=60, description="max_shifts: which shifts")
    limit: int | None = Field(default=None, ge=0, le=21)
    enabled: bool = True


class CustomRuleOut(ApiModel):
    id: int
    kind: str
    employee_id: int | None
    other_employee_id: int | None
    label: str | None
    limit: int | None
    enabled: bool
    text: str = Field(description="The rule as a sentence")
    paused_because: str | None = Field(description="Set when it does nothing now, e.g. someone left")


class ClashOut(ApiModel):
    week_start: date
    shift_id: int
    shift_text: str
    message: str
    status: str


class CustomRulesOut(ApiModel):
    rules: list[CustomRuleOut]
    labels: list[str] = Field(description="Shift labels in use, for 'limit a kind of shift'")


class SavedRuleOut(ApiModel):
    rule: CustomRuleOut
    clashes: list[ClashOut] = Field(description="Upcoming shifts that already break it")


def _rule_out(view) -> CustomRuleOut:
    row = view.rule
    return CustomRuleOut(
        id=row.id, kind=row.kind, employee_id=row.employee_id,
        other_employee_id=row.other_employee_id, label=row.label, limit=row.limit,
        enabled=row.enabled, text=view.text, paused_because=view.paused_because,
    )


def _saved(session: Session, restaurant_id: int, view) -> SavedRuleOut:
    found = upcoming_clashes(session, restaurant_id, view.rule.id)
    return SavedRuleOut(rule=_rule_out(view), clashes=[ClashOut(**c.__dict__) for c in found])


@router.get("/{restaurant_id}/custom-rules", response_model=CustomRulesOut)
def read_custom_rules(restaurant_id: int, session: Session = Depends(get_session)) -> CustomRulesOut:
    """Your own rules, as sentences, and the shift labels you can limit."""
    with service_errors():
        rules = list_rules(session, restaurant_id)
        labels = session.scalars(
            select(func.min(db.Shift.label))
            .where(db.Shift.restaurant_id == restaurant_id, db.Shift.label.is_not(None))
            .group_by(func.lower(db.Shift.label))
            .order_by(func.lower(db.Shift.label))
        ).all()
        return CustomRulesOut(rules=[_rule_out(v) for v in rules], labels=list(labels))


@router.post("/{restaurant_id}/custom-rules", response_model=SavedRuleOut, status_code=201)
def add_custom_rule(
    restaurant_id: int, request: CustomRuleIn, session: Session = Depends(get_session)
) -> SavedRuleOut:
    """Add a rule. The answer lists upcoming shifts that already break it."""
    with service_errors():
        view = create_rule(session, restaurant_id, RuleSpec(**request.model_dump()))
        session.commit()
        return _saved(session, restaurant_id, view)


@router.put("/{restaurant_id}/custom-rules/{rule_id}", response_model=SavedRuleOut)
def change_custom_rule(
    restaurant_id: int, rule_id: int, request: CustomRuleIn,
    session: Session = Depends(get_session),
) -> SavedRuleOut:
    """Change a rule, or switch it on or off."""
    with service_errors():
        view = update_rule(session, restaurant_id, rule_id, RuleSpec(**request.model_dump()))
        session.commit()
        return _saved(session, restaurant_id, view)


@router.delete("/{restaurant_id}/custom-rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_custom_rule(
    restaurant_id: int, rule_id: int, session: Session = Depends(get_session)
) -> Response:
    with service_errors():
        delete_rule(session, restaurant_id, rule_id)
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
