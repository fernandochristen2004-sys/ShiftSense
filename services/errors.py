"""Errors shared by the services layer."""


class ConflictError(RuntimeError):
    """The change clashes with existing data (a duplicate name, or a record in use)."""


class LimitReachedError(RuntimeError):
    """A usage limit is used up for now (for example, AI imports per day)."""


class UnavailableError(RuntimeError):
    """An outside service ShiftSense relies on can't be used right now."""


class TooLargeError(ValueError):
    """An upload is bigger than allowed."""
