"""Deleting old versions of a week (the History page).

The published version is what staff see, so it's never deleted. Anything else
can go: drafts and versions a newer one replaced. A draft made from a deleted
version goes with it (it was built on a week that no longer exists, so it
could never be published). Versions kept that pointed at a deleted one now
point at what that one was based on.
"""

from datetime import datetime

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from db import models as db

PUBLISHED = "The published schedule can't be deleted."


def delete_version(session: Session, restaurant_id: int, schedule_id: int) -> int:
    """Delete one version (and drafts made from it). Returns how many went."""
    schedule = session.scalar(
        select(db.Schedule).where(
            db.Schedule.restaurant_id == restaurant_id, db.Schedule.id == schedule_id
        )
    )
    if schedule is None:
        raise LookupError("That version no longer exists. Reload the page.")
    if schedule.status == "published":
        raise ValueError(PUBLISHED)
    return _delete(session, restaurant_id, schedule.period_start, {schedule.id})


def delete_old_versions(session: Session, restaurant_id: int, period_start: datetime) -> int:
    """Delete every version of a week except the published one. Returns how many went."""
    ids = set(
        session.scalars(
            select(db.Schedule.id).where(
                db.Schedule.restaurant_id == restaurant_id,
                db.Schedule.period_start == period_start,
                db.Schedule.status != "published",
            )
        )
    )
    return _delete(session, restaurant_id, period_start, ids) if ids else 0


def _delete(session: Session, restaurant_id: int, period_start: datetime, ids: set[int]) -> int:
    week = session.execute(
        select(db.Schedule.id, db.Schedule.based_on_id, db.Schedule.status).where(
            db.Schedule.restaurant_id == restaurant_id,
            db.Schedule.period_start == period_start,
        )
    ).all()
    based_on = {row.id: row.based_on_id for row in week}

    # Drafts built on a deleted version go too (and drafts built on those).
    grew = True
    while grew:
        grew = False
        for row in week:
            if row.id not in ids and row.status == "draft" and row.based_on_id in ids:
                ids.add(row.id)
                grew = True

    # Kept versions skip over deleted ones to the nearest kept ancestor.
    for row in week:
        if row.id in ids or row.based_on_id not in ids:
            continue
        ancestor = row.based_on_id
        while ancestor in ids:
            ancestor = based_on.get(ancestor)
        session.execute(
            update(db.Schedule)
            .where(db.Schedule.restaurant_id == restaurant_id, db.Schedule.id == row.id)
            .values(based_on_id=ancestor, row_version=db.Schedule.row_version + 1)
            .execution_options(synchronize_session=False)
        )

    # Unlink first: a version can't go while another deleted one still points at it.
    where = (db.Schedule.restaurant_id == restaurant_id) & db.Schedule.id.in_(ids)
    session.execute(
        update(db.Schedule).where(where).values(based_on_id=None)
        .execution_options(synchronize_session=False)
    )
    session.execute(delete(db.Schedule).where(where).execution_options(synchronize_session=False))
    session.expire_all()
    return len(ids)
