"""Domain errors reach the client as the HTTP status and body the routes always returned."""

import json
import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.log_format import JsonFormatter
from app.core.request_log import RequestLogMiddleware
from app.routers.errors import register_error_handlers
from app.services.errors import Conflict, Forbidden, InvalidInput, NotFound, OperationFailed, StorageFull, Unavailable


@pytest.mark.parametrize(
    ("error", "status"),
    [(InvalidInput, 422), (Conflict, 409), (Forbidden, 403), (NotFound, 404), (OperationFailed, 500), (Unavailable, 503), (StorageFull, 507)],
)
def test_error_maps_to_status_and_detail(error, status):
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/boom")
    def boom():
        raise error("nope")

    response = TestClient(app).get("/boom")
    assert (response.status_code, response.json()) == (status, {"detail": "nope"})


@pytest.fixture
def lines():
    """Every app log line written during a test, as the parsed JSON the log file would hold."""
    written = []

    class _Collect(logging.Handler):
        def emit(self, record):
            if record.name.startswith("ledger"):
                written.append(json.loads(self.format(record)))

    handler = _Collect()
    handler.setFormatter(JsonFormatter("backend"))
    root = logging.getLogger()
    previous_level = root.level
    root.addHandler(handler)
    root.setLevel(logging.DEBUG)
    yield written
    root.removeHandler(handler)
    root.setLevel(previous_level)


def _error_lines(lines):
    return [line for line in lines if line["severity_text"] == "ERROR"]


def _app_raising(error):
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/boom")
    def boom():
        raise error("mock message")

    app.add_middleware(RequestLogMiddleware)
    return TestClient(app)


@pytest.mark.parametrize(("error", "status"), [(OperationFailed, 500), (StorageFull, 507), (Unavailable, 503)])
def test_a_5xx_service_error_logs_one_error_line_with_its_type_message_and_request_id(error, status, lines):
    response = _app_raising(error).get("/boom")

    assert (response.status_code, response.json()) == (status, {"detail": "mock message"})
    errors = [line for line in lines if line["attributes"].get("event") == "request.service_error"]
    assert len(errors) == 1
    assert errors[0]["severity_text"] == "ERROR"
    assert errors[0]["attributes"]["error_type"] == error.__name__
    assert errors[0]["attributes"]["error_message"] == "mock message"
    assert errors[0]["attributes"]["status"] == status
    assert errors[0]["trace_id"] == response.headers["x-request-id"]


@pytest.mark.parametrize("error", [InvalidInput, Conflict, Forbidden, NotFound])
def test_a_4xx_service_error_adds_no_error_line(error, lines):
    _app_raising(error).get("/boom")

    assert [line for line in lines if line["attributes"].get("event") == "request.service_error"] == []
    assert [line["attributes"]["event"] for line in _error_lines(lines)] == []
