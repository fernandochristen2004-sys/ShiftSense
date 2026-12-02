"""How many hours each person works in a week, for the Team page.

From the published schedule, or the newest draft when nothing is published
yet (so a manager sees hours while building a week). Nothing at all = no hours.
"""

from dataclasses import dataclass
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from db import models as db
from services.loading import load_restaurant
from services.scheduling import current_published
from services.weeks import week_bounds


@dataclass(frozen=True)
class WeekHours:
    source: str | None  # "published", "draft", or None when the week has no schedule
    hours: dict[int, float]  # employee id -> hours; people with none are left out


def week_hours(session: Session, restaurant_id: int, week_start: date) -> WeekHours:
    restaurant = load_restaurant(session, restaurant_id)
    period_start, _ = week_bounds(week_start, ZoneInfo(restaurant.timezone))

    schedule = current_published(session, restaurant_id, period_start)
    source = "published"
    if schedule is None:
        schedule = session.scalars(
            select(db.Schedule)
            .where(
                db.Schedule.restaurant_id == restaurant_id,
                db.Schedule.period_start == period_start,
                db.Schedule.status == "draft",
            )
            .order_by(db.Schedule.revision_number.desc())
            .limit(1)
        ).first()
        source = "draft"
    if schedule is None:
        return WeekHours(None, {})

    seconds = func.sum(func.extract("epoch", db.Shift.ends_at - db.Shift.starts_at))
    rows = session.execute(
        select(db.Assignment.employee_id, seconds)
        .join(
            db.Shift,
            (db.Shift.restaurant_id == db.Assignment.restaurant_id)
            & (db.Shift.id == db.Assignment.shift_id),
        )
        .where(db.Assignment.schedule_id == schedule.id)
        .group_by(db.Assignment.employee_id)
    ).all()
    return WeekHours(source, {employee_id: round(float(total) / 3600, 2) for employee_id, total in rows})
