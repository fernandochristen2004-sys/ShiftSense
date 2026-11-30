"""JSON models for importing shifts from a photo or PDF of a schedule."""

from datetime import date, time

from pydantic import Field

from api.schemas import ApiModel
from api.stored_schemas import ShiftOut


class ImportedRowOut(ApiModel):
    """One role in one shift, as read. null = couldn't be read; problems say why."""

    day: int | None = Field(description="0 = Monday ... 6 = Sunday")
    start_time: time | None
    end_time: time | None = Field(description="Earlier than start_time = ends the next day")
    label: str | None
    role: str | None = Field(description="One of the restaurant's roles, or null")
    role_written: str | None = Field(description="The role as the document wrote it")
    count: int | None
    names: list[str]
    problems: list[str] = Field(description="Empty when the row read cleanly")


class NewPersonOut(ApiModel):
    name: str
    roles: list[str] = Field(description="Roles they were written down for")


class ImportOut(ApiModel):
    import_id: int
    file_name: str
    rows: list[ImportedRowOut]
    new_people: list[NewPersonOut] = Field(description="Names not on the staff list")
    new_roles: list[str] = Field(description="Roles written that the restaurant doesn't have")


class ImportedNeedIn(ApiModel):
    """One role the shift needs, and who the schedule named for it."""

    role: str = Field(min_length=1, max_length=40)
    count: int = Field(ge=1, le=50)
    min_count: int = Field(
        default=0, ge=0, le=50,
        description="Fewest it can run with. 0 (the default for imports) lets seats stay empty",
    )
    people: list[str] = Field(
        default_factory=list, max_length=50,
        description="Names from the schedule; placed where the rules allow",
    )


class ImportedShiftIn(ApiModel):
    weekday: int = Field(ge=0, le=6, description="0 = Monday")
    start_time: time
    end_time: time = Field(description="Earlier than start_time = ends the next day")
    label: str | None = Field(default=None, max_length=60)
    requirements: list[ImportedNeedIn] = Field(min_length=1, max_length=20)


class NewStaffIn(ApiModel):
    name: str = Field(min_length=1, max_length=80)
    roles: list[str] = Field(default_factory=list, max_length=20)
    max_hours: int | None = Field(
        default=None, ge=0, le=168, description="Leave out for the restaurant's default (Rules)"
    )


class SaveImportIn(ApiModel):
    """What the person checked and wants saved."""

    week_start: date = Field(description="Monday of the (empty) week to fill")
    shifts: list[ImportedShiftIn] = Field(min_length=1, max_length=100)
    new_roles: list[str] = Field(default_factory=list, max_length=20)
    new_staff: list[NewStaffIn] = Field(default_factory=list, max_length=50)


class UnplacedOut(ApiModel):
    shift_id: int
    role: str
    name: str
    reason: str = Field(description='Plain words, e.g. "Kofi has no working hours set yet."')


class SavedImportOut(ApiModel):
    shifts: list[ShiftOut]
    roles_added: list[str]
    staff_added: list[str]
    schedule_id: int | None = Field(
        description="The draft with the named people placed, if any were named and it could be saved"
    )
    placed: int = Field(description="People put into their seats")
    unplaced: list[UnplacedOut] = Field(description="People who couldn't be placed, and why")
    not_saved: str | None = Field(description="Why no draft was saved, when people were named")
