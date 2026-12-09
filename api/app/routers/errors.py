"""Map the services' domain errors to HTTP responses."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.core.log_context import log_event
from app.services.errors import Conflict, Forbidden, InvalidInput, NotFound, OperationFailed, ServiceError, StorageFull, Unavailable

log = logging.getLogger("ledger.errors")

SERVICE_ERROR_EVENT = "request.service_error"
_SERVER_ERROR = 500

STATUS_BY_ERROR: dict[type[ServiceError], int] = {
    InvalidInput: 422,
    Conflict: 409,
    Forbidden: 403,
    NotFound: 404,
    OperationFailed: 500,
    Unavailable: 503,
    StorageFull: 507,
}


def register_error_handlers(app: FastAPI) -> None:
    for error_type, status_code in STATUS_BY_ERROR.items():
        def handler(request: Request, exc: ServiceError, status_code: int = status_code) -> JSONResponse:
            # A 4xx is the caller's doing and the access line already records it. A 5xx is ours, so it gets an
            # ERROR line. A service error's message is what the client sees, so it is safe to log as it is.
            if status_code >= _SERVER_ERROR:
                log_event(
                    log, logging.ERROR, SERVICE_ERROR_EVENT, f"{type(exc).__name__}: {exc}",
                    status=status_code, error_type=type(exc).__name__, error_message=str(exc),
                )
            return JSONResponse({"detail": str(exc), **getattr(exc, "fields", {})}, status_code=status_code)

        app.add_exception_handler(error_type, handler)
