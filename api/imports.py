"""Importing a week of shifts from a photo or PDF: read it, then save what was checked.

    POST /restaurants/{id}/imports?file_name=...   the file itself as the body
    POST /restaurants/{id}/imports/{import_id}/save

The file is sent as the raw request body (its type is worked out from its
bytes), so no form-upload library is needed. Reading can take a while, since
an AI model reads the file; it runs in a worker thread so other requests
aren't held up.
"""

from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from api.auth import get_current_user, require_restaurant_access
from api.deps import get_session
from api.errors import error, service_errors
from api.import_schemas import (
    ImportedRowOut,
    ImportOut,
    NewPersonOut,
    SavedImportOut,
    SaveImportIn,
    UnplacedOut,
)
from api.shifts import shift_outs
from db import models as db
from services.ai_reading import ScheduleReader
from services.loading import load_restaurant
from services.schedule_import import (
    MAX_BYTES,
    ImportReading,
    NewStaff,
    read_schedule_file,
    save_import,
)
from services.shifts import Need
from services.week_plans import PlannedShift

router = APIRouter(
    prefix="/restaurants",
    tags=["imports"],
    dependencies=[Depends(require_restaurant_access)],  # members only
)


def get_schedule_reader() -> ScheduleReader | None:
    """None = the one set up on the server (services.ai_reading). Tests swap in a fake."""
    return None


@router.post("/{restaurant_id}/imports", response_model=ImportOut)
async def read_import(
    restaurant_id: int,
    request: Request,
    file_name: str = Query(default="upload", max_length=200),
    user: db.User | None = Depends(get_current_user),
    session: Session = Depends(get_session),
    reader: ScheduleReader | None = Depends(get_schedule_reader),
) -> ImportOut:
    """Have the AI read a schedule photo (JPG, PNG, WebP) or PDF (up to 5 pages, 10 MB).

    Nothing is saved but a record of the import (for the daily limits). Check
    the rows, fix anything flagged, then save them with .../save.
    """
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BYTES:
        raise error(413, "too_large", "That file is over 10 MB. Try a smaller photo or fewer pages.")
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BYTES:
            raise error(413, "too_large", "That file is over 10 MB. Try a smaller photo or fewer pages.")

    def read() -> ImportReading:
        try:
            return read_schedule_file(
                session,
                restaurant_id,
                user_id=user.id if user else None,
                is_guest=bool(user and user.is_guest),
                file_name=file_name,
                data=bytes(data),
                reader=reader,
            )
        finally:
            session.commit()  # keep the record even when reading fails: it counts

    with service_errors():
        reading = await run_in_threadpool(read)
    return ImportOut(
        import_id=reading.import_id,
        file_name=reading.file_name,
        rows=[
            ImportedRowOut(
                day=row.day,
                start_time=row.start,
                end_time=row.end,
                label=row.label,
                role=row.role,
                role_written=row.role_written,
                count=row.count,
                names=list(row.names),
                problems=list(row.problems),
            )
            for row in reading.rows
        ],
        new_people=[NewPersonOut(name=p.name, roles=list(p.roles)) for p in reading.new_people],
        new_roles=reading.new_roles,
    )


@router.post(
    "/{restaurant_id}/imports/{import_id}/save",
    response_model=SavedImportOut,
    status_code=status.HTTP_201_CREATED,
)
def save_checked_import(
    restaurant_id: int,
    import_id: int,
    request: SaveImportIn,
    session: Session = Depends(get_session),
) -> SavedImportOut:
    """Create the new roles and staff, then the shifts, then place the named people.

    Only fills a week with no shifts yet (409 otherwise), like copying a week.
    People named in `requirements[].people` go into a draft schedule wherever
    the rules allow; `unplaced` says who couldn't and why. New staff start with
    no working hours, so they stay unplaced until their hours are set.
    """
    with service_errors():
        saved = save_import(
            session,
            restaurant_id,
            import_id,
            week_start=request.week_start,
            shifts=[
                PlannedShift(
                    weekday=shift.weekday,
                    start_time=shift.start_time,
                    end_time=shift.end_time,
                    label=shift.label,
                    needs=tuple(
                        Need(r.role, r.count, min(r.min_count, r.count))
                        for r in shift.requirements
                    ),
                )
                for shift in request.shifts
            ],
            people=[
                {r.role: tuple(r.people) for r in shift.requirements}
                for shift in request.shifts
            ],
            new_roles=request.new_roles,
            new_staff=[
                NewStaff(p.name, tuple(p.roles), p.max_hours) for p in request.new_staff
            ],
        )
        session.commit()
        tz = ZoneInfo(load_restaurant(session, restaurant_id).timezone)
        placement = saved.placement
        return SavedImportOut(
            shifts=shift_outs(session, saved.shifts, tz),
            roles_added=saved.roles_added,
            staff_added=saved.staff_added,
            schedule_id=placement.schedule.id if placement.schedule else None,
            placed=placement.placed,
            unplaced=[
                UnplacedOut(shift_id=u.shift_id, role=u.role, name=u.name, reason=u.reason)
                for u in placement.unplaced
            ],
            not_saved=placement.not_saved,
        )
