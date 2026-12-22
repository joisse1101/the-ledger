"""Domain errors services raise; the routers' handlers turn them into HTTP responses."""

from __future__ import annotations


class ServiceError(Exception):
    """Base class; the message is what the client sees. `fields` are extra keys for the error body."""

    fields: dict = {}


# The stable `reason` keys of a failed start, so a page need not match message text.
REASON_FOLDER_MISSING = "folder_missing"
REASON_LIMIT = "limit"


def with_reason(error: "ServiceError", reason: str) -> "ServiceError":
    """Give an error a stable `reason` key in its response body, next to the unchanged message."""
    error.fields = {**error.fields, "reason": reason}
    return error


class InvalidInput(ServiceError):
    """The input is well-formed but doesn't fit the stored state (HTTP 422)."""


class Conflict(ServiceError):
    """The state moved on while the caller was acting (HTTP 409)."""


class RunningElsewhere(Conflict):
    """A resume names a session that a process outside the portal runs (HTTP 409). The response also
    carries the `session_id`, so a continue tells the client which session to guide the user about."""

    def __init__(self, message: str, session_id: str) -> None:
        super().__init__(message)
        self.fields = {"state": "running_elsewhere", "session_id": session_id}


class Forbidden(ServiceError):
    """The caller may not do this (HTTP 403)."""


class NotFound(ServiceError):
    """The thing asked for doesn't exist (HTTP 404)."""


class OperationFailed(ServiceError):
    """The server could not carry the request out (HTTP 500)."""


class EstimateFailed(OperationFailed):
    """The estimate for a Claude run could not be worked out (HTTP 500); nothing was sent to Claude."""


class Unavailable(ServiceError):
    """A feature the request needs isn't available right now (HTTP 503)."""


class StorageFull(ServiceError):
    """There is no room to store what was sent (HTTP 507)."""
