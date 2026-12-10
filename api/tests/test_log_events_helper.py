"""The shared `logged` fixture and `events` helper in `tests/log_events.py`."""

import logging

from fastapi import FastAPI
from starlette.testclient import TestClient

from app.core.log_context import log_event
from app.core.request_log import RequestLogMiddleware
from log_events import events, named

app_log = logging.getLogger("app.test_log_events_helper")
other_log = logging.getLogger("ledger.test_log_events_helper")


def test_an_event_with_attributes_comes_back_as_event_severity_and_attributes(logged):
    log_event(app_log, logging.INFO, "file_drop.upload", "File stored", name="a.txt", size=19, result="ok")

    assert events(logged) == [("file_drop.upload", "INFO", {"name": "a.txt", "size": 19, "result": "ok"})]


def test_an_old_style_message_has_no_event_and_no_attributes(logged):
    app_log.warning("free-form text %s", "kept as the body")

    assert events(logged) == [(None, "WARNING", {})]
    assert logged[0]["body"] == "free-form text kept as the body"


def test_a_line_from_inside_a_request_carries_the_requests_trace_id(logged):
    app = FastAPI()

    @app.get("/api/ping")
    def ping() -> dict:
        log_event(app_log, logging.INFO, "test.inside", "Inside a request")
        return {"ok": True}

    app.add_middleware(RequestLogMiddleware)
    response = TestClient(app, headers={"x-requested-with": "ledger"}).get("/api/ping")

    inside = named(logged, "test.inside")
    assert len(inside) == 1
    assert inside[0]["trace_id"] == response.headers["x-request-id"]


def test_a_line_from_outside_a_request_has_no_trace_id(logged):
    log_event(app_log, logging.INFO, "test.outside", "Outside a request")

    assert "trace_id" not in named(logged, "test.outside")[0]


def test_only_loggers_named_app_are_kept(logged):
    other_log.warning("not ours")
    log_event(app_log, logging.INFO, "test.kept", "Ours")

    assert [event for event, _, _ in events(logged)] == ["test.kept"]


def test_the_root_logger_level_is_debug_during_a_test(logged):
    log_event(app_log, logging.DEBUG, "test.debug", "A debug line")

    assert events(logged) == [("test.debug", "DEBUG", {})]
