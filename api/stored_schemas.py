"""JSON models for the endpoints that work with stored restaurant data."""

from datetime import date, datetime, time

from typing import Literal

from pydantic import AwareDatetime, Field

from api.schemas import ApiModel, ChangeOut, ShortageOut


# Requests

class DraftRequest(ApiModel):
    deterministic: bool = Field(default=False, description="Same result every run (slower)")


class CoverIn(ApiModel):
    """Lock this person into the slot a call-out left (a chosen repair option)."""

    shift_id: int = Field(gt=0)
    role: str = Field(min_length=1)
    employee_id: int = Field(gt=0)


class RepairRequest(ApiModel):
    deterministic: bool = Field(default=False, description="Same result every run (slower)")
    cover: CoverIn | None = Field(
        default=None, description="Save this option from /repair-options (use deterministic)",
    )


class OptionsRequest(ApiModel):
    """The recorded call-out to find cover for."""

    shift_id: int = Field(gt=0)
    employee_id: int = Field(gt=0)


class PublishRequest(ApiModel):
    expected_row_version: int = Field(
        ge=1, description="The row_version you loaded. Publishing is refused if it changed",
    )
    accept_shortages: bool = Field(
        default=False, description="Confirm publishing a schedule that is short-staffed",
    )


class StoredCalloutIn(ApiModel):
    shift_id: int = Field(gt=0)
    employee_id: int = Field(gt=0)
    rest_of_day: bool = Field(
        default=True,
        description="Also keep them off any shift until 06:00 the next morning (restaurant time)",
    )
    note: str | None = Field(default=None, max_length=500)


class LockIn(ApiModel):
    shift_id: int = Field(gt=0)
    employee_id: int = Field(gt=0)
    kind: Literal["must_work", "must_not_work"] = Field(
        description="must_work: always on this shift, in `role`. must_not_work: never on it"
    )
    role: str | None = Field(default=None, max_length=60, description="must_work only")


# Responses

class StoredAssignmentOut(ApiModel):
    shift_id: int
    role: str
    employee_id: int
    employee_name: str


class PersonHoursOut(ApiModel):
    employee_id: int
    hours: float


class WeekHoursOut(ApiModel):
    source: str | None = Field(description="published, draft, or null when the week has no schedule")
    hours: list[PersonHoursOut] = Field(description="People with no hours are left out")


class ScheduleSummary(ApiModel):
    id: int
    revision_number: int
    status: str = Field(description="draft, published or archived")
    row_version: int = Field(description="Send this back when publishing")
    based_on_id: int | None = Field(description="The revision a repair was built from")
    period_start: AwareDatetime
    period_end: AwareDatetime
    solver_status: str | None
    fully_covered: bool | None
    shortages: list[ShortageOut]
    assignment_changes: int | None = Field(description="Repairs only")
    created_at: datetime
    published_at: datetime | None
    restored_from: int | None = Field(
        default=None, description="The version number this one brought back"
    )


class ScheduleDetail(ScheduleSummary):
    assignments: list[StoredAssignmentOut]
    changes: list[ChangeOut] | None = Field(
        description="Differences from the revision it was based on; null for new drafts",
    )
    objective_values: dict[str, int]
    schedule_metrics: dict[str, int | float]


class PersonOut(ApiModel):
    employee_id: int
    name: str


class CandidateOut(ApiModel):
    """Someone with the right skill, and what keeps them out of the gap."""

    employee_id: int
    name: str
    reason: str | None = Field(
        description="on_shift, busy, rest, max_hours, your_rule, unavailable, called_out; "
        "null = free",
    )
    other_shift_id: int | None = Field(description="busy / rest: the shift in the way")
    other_role: str | None = Field(description="on_shift: the role they already have")
    worked_hours: float | None = Field(description="max_hours: hours already scheduled")
    max_hours: int | None = Field(description="max_hours: their limit")
    rule: str | None = Field(default=None, description="your_rule: the manager's rule")


class GapOut(ApiModel):
    shift_id: int
    role: str
    called_out: list[PersonOut]
    candidates: list[CandidateOut] = Field(description="Ordered: easiest to act on first")


class ExplanationOut(ApiModel):
    """Why call-outs can't be covered."""

    summary: str = Field(description="The same, as plain sentences")
    together_only: bool = Field(
        description="Every gap has someone free on its own, just not all at once",
    )
    gaps: list[GapOut] = Field(description="The gaps nobody can fill")


class BlockerOut(ApiModel):
    """A shift role that can't reach its minimum: too few people could work it."""

    shift_id: int
    role: str
    needed: int = Field(description="The shift's minimum for this role")
    available: int = Field(description="People with the role who are free for the whole shift")


class DraftResponse(ApiModel):
    """The engine's outcome and, if a schedule was found, the saved draft."""

    status: str = Field(description="OPTIMAL, FEASIBLE, INFEASIBLE or UNKNOWN")
    conflicts: list[str]
    stage_statuses: dict[str, str]
    schedule: ScheduleDetail | None = Field(description="null when nothing was saved")
    explanation: ExplanationOut | None = Field(
        default=None, description="Repairs only: why the call-outs can't be covered",
    )
    blockers: list[BlockerOut] = Field(
        default_factory=list,
        description="When nothing was found: shift roles too few people can work",
    )


class RepairOptionOut(ApiModel):
    """One complete way to cover a call-out. Not saved until chosen."""

    cover: PersonOut | None = Field(description="Who fills the slot; null = left empty")
    extra_missing: int = Field(description="Positions short beyond the published week")
    changes: int = Field(description="Assignments changed from the published week")
    fairness_change_hours: float = Field(
        description="Change in total distance from hour targets; negative is fairer",
    )
    cover_week_hours: float | None
    cover_max_hours: int | None
    cover_same_day_shift_ids: list[int] = Field(description="The cover's other shifts that day")
    change_list: list[ChangeOut]
    assignments: list[StoredAssignmentOut]
    shortages: list[ShortageOut]


class OptionsOut(ApiModel):
    shift_id: int
    role: str
    options: list[RepairOptionOut] = Field(description="Best first")
    why: ExplanationOut | None = Field(description="When nobody can fill the slot")


class LockOut(ApiModel):
    id: int
    shift_id: int
    employee_id: int
    employee_name: str
    role: str | None
    kind: str


class CalloutOut(ApiModel):
    id: int
    shift_id: int
    employee_id: int
    rest_of_day: bool
    note: str | None
    reported_at: datetime


# Restaurant and week data, for the dashboard

class RestaurantIn(ApiModel):
    name: str = Field(min_length=1, max_length=80, examples=["Spice Garden"])
    timezone: str = Field(examples=["Asia/Colombo"], description="IANA timezone name")
    roles: list[str] = Field(
        default_factory=list, max_length=30, examples=[["cook", "server", "host"]],
    )


class RestaurantOut(ApiModel):
    id: int
    name: str
    timezone: str = Field(description="IANA name; local times below use it")
    is_demo: bool = Field(default=False, description="Sample data to try the app with")
    logo_version: str | None = Field(default=None, description="Changes when the picture does; null = none")


class RequirementOut(ApiModel):
    role: str
    count: int = Field(description="Target number of people")
    min_count: int = Field(description="Fewest people the shift can run with")


class ShiftOut(ApiModel):
    id: int
    label: str | None
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    local_date: date = Field(description="The day the shift starts, restaurant time")
    local_start: time = Field(description="Restaurant time")
    local_end: time = Field(description="Restaurant time; earlier than local_start if it ends after midnight")
    requirements: list[RequirementOut]


# Call-out risk

class CalloutRiskOut(ApiModel):
    shift_id: int
    employee_id: int
    employee_name: str
    role: str
    level: str = Field(description="covered, short (positions left unfilled) or no_fix")
    extra_missing: int | None = Field(description="Positions left unfilled; null when no fix exists")
    changes: int | None = Field(description="Changes the repair needs; null when no fix exists")
    why: ExplanationOut | None = Field(description="Why no repair exists (no_fix only)")


class RiskReportOut(ApiModel):
    schedule_id: int
    week_fixable: bool = Field(
        description="False when call-outs already recorded can't be repaired; risks is then empty",
    )
    blocker: ExplanationOut | None = Field(
        description="Why the week can't be fixed, when week_fixable is false",
    )
    baseline_missing: int = Field(description="Positions already short before any new call-out")
    checked: int = Field(description="Assignments simulated")
    at_risk: int = Field(description="Call-outs that would leave the week worse off")
    risks: list[CalloutRiskOut]
