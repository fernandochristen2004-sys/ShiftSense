"""JSON models for importing shifts from a photo or PDF of a schedule."""

from datetime import date, time

from pydantic import Field

from api.schemas import ApiModel
from api.shift_schemas import RequirementIn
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


class ImportedShiftIn(ApiModel):
    weekday: int = Field(ge=0, le=6, description="0 = Monday")
    start_time: time
    end_time: time = Field(description="Earlier than start_time = ends the next day")
    label: str | None = Field(default=None, max_length=60)
    requirements: list[RequirementIn] = Field(min_length=1, max_length=20)


class NewStaffIn(ApiModel):
    name: str = Field(min_length=1, max_length=80)
    roles: list[str] = Field(default_factory=list, max_length=20)
    max_hours: int = Field(default=40, ge=0, le=168)


class SaveImportIn(ApiModel):
    """What the person checked and wants saved."""

    week_start: date = Field(description="Monday of the (empty) week to fill")
    shifts: list[ImportedShiftIn] = Field(min_length=1, max_length=100)
    new_roles: list[str] = Field(default_factory=list, max_length=20)
    new_staff: list[NewStaffIn] = Field(default_factory=list, max_length=50)


class SavedImportOut(ApiModel):
    shifts: list[ShiftOut]
    roles_added: list[str]
    staff_added: list[str]
