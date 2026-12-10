import json
import logging
import re
import sys

import pytest

from app.core import instance, log_context, log_format

DEV = instance.Instance("dev", None, None)
STABLE = instance.Instance("stable", "1.2.3", "abc1234")


def _record(message="hello", level=logging.INFO, args=(), exc_info=None, **fields):
    record = logging.LogRecord("mock.logger", level, __file__, 1, message, args, exc_info)
    if fields:
        record.ledger_log = fields
    return record


def _event(event, **attributes):
    return {"event": event, "attributes": attributes}


def _json(record, service="backend", copy=DEV):
    return json.loads(log_format.JsonFormatter(service, copy).format(record))


def _raised(message):
    try:
        raise ValueError(message)
    except ValueError:
        return sys.exc_info()


# JSON fields

def test_the_json_line_has_every_field_for_an_event_in_a_request():
    token = log_context.set_request_id("b" * 32)
    try:
        line = _json(_record("it happened", logging.WARNING, **_event("demo.event", count=3)), copy=STABLE)
    finally:
        log_context.reset_request_id(token)
    assert set(line) == {"timestamp", "severity_text", "severity_number", "body", "attributes", "resource", "trace_id"}
    assert line["severity_text"] == "WARNING"
    assert line["severity_number"] == 13
    assert line["body"] == "it happened"
    assert line["attributes"] == {"event": "demo.event", "count": 3}
    assert line["resource"] == {"service.name": "backend", "ledger.role": "stable", "service.version": "1.2.3"}
    assert line["trace_id"] == "b" * 32


def test_the_timestamp_is_utc_iso_8601():
    record = _record()
    record.created = 1_700_000_000.123
    assert _json(record)["timestamp"] == "2023-11-14T22:13:20.123Z"


def test_a_dev_copy_has_a_role_and_no_version():
    resource = _json(_record(), service="terminal-host")["resource"]
    assert resource == {"service.name": "terminal-host", "ledger.role": "dev"}


@pytest.mark.parametrize(
    ("level", "text", "number"),
    [
        (logging.DEBUG, "DEBUG", 5),
        (logging.INFO, "INFO", 9),
        (logging.WARNING, "WARNING", 13),
        (logging.ERROR, "ERROR", 17),
        (logging.CRITICAL, "CRITICAL", 21),
    ],
)
def test_the_five_levels_map_to_opentelemetry_severity_numbers(level, text, number):
    line = _json(_record(level=level))
    assert (line["severity_text"], line["severity_number"]) == (text, number)


def test_a_line_with_no_request_id_has_no_trace_id():
    assert "trace_id" not in _json(_record())


def test_a_line_without_an_event_has_no_event_attribute():
    assert _json(_record(**{"event": None, "attributes": {"a": 1}}))["attributes"] == {"a": 1}


def test_an_old_style_percent_message_becomes_the_body_with_empty_attributes():
    line = _json(_record("file_drop op=upload name=%s", args=("mock.txt",)))
    assert line["body"] == "file_drop op=upload name=mock.txt"
    assert line["attributes"] == {}


def test_a_value_json_cannot_encode_is_written_as_text():
    line = _json(_record(**_event("demo.event", path=object)))
    assert line["attributes"]["path"].startswith("<class")


def test_an_exception_adds_its_type_message_and_traceback_as_attributes():
    line = _json(_record("failed", logging.ERROR, exc_info=_raised("mock failure"), **_event("demo.failed", op="mock")))
    attributes = line["attributes"]
    assert attributes["op"] == "mock"
    assert attributes["exception.type"] == "ValueError"
    assert attributes["exception.message"] == "mock failure"
    assert "Traceback (most recent call last)" in attributes["exception.stacktrace"]
    assert "ValueError: mock failure" in attributes["exception.stacktrace"]


def test_an_exception_on_an_old_style_line_still_fills_the_exception_attributes():
    line = _json(_record("failed", logging.ERROR, exc_info=_raised("mock failure")))
    assert line["attributes"]["exception.message"] == "mock failure"


# Console line

def test_the_console_line_has_time_level_logger_body_attributes_and_the_short_request_id():
    token = log_context.set_request_id("0123456789abcdef" * 2)
    try:
        text = log_format.ConsoleFormatter().format(_record("it happened", logging.WARNING, **_event("demo.event", count=3)))
    finally:
        log_context.reset_request_id(token)
    assert re.match(r"^\d\d:\d\d:\d\d WARNING  mock\.logger it happened event=demo\.event count=3 request=01234567$", text)


def test_the_console_line_without_a_request_id_has_no_request_part():
    text = log_format.ConsoleFormatter().format(_record("plain"))
    assert "request=" not in text
    assert text.endswith("INFO     mock.logger plain")


def test_the_console_line_for_an_old_style_message_has_no_attributes():
    text = log_format.ConsoleFormatter().format(_record("x=%s", args=("mock",)))
    assert text.endswith("mock.logger x=mock")


def test_the_console_line_shows_the_traceback_below():
    text = log_format.ConsoleFormatter().format(_record("failed", logging.ERROR, exc_info=_raised("mock failure")))
    first, _, rest = text.partition("\n")
    assert first.endswith("failed")
    assert "ValueError: mock failure" in rest


# Redaction

@pytest.mark.parametrize("key", ["token", "Secret", "api_key", "download_TICKET", "Authorization", "cookie", "db_password"])
def test_a_secret_attribute_is_masked_in_both_formatters(key):
    record = _record(**_event("demo.event", **{key: "mock-secret-value"}))
    assert _json(record)["attributes"][key] == "***"
    console = log_format.ConsoleFormatter().format(record)
    assert f"{key}=***" in console
    assert "mock-secret-value" not in console


def test_a_non_secret_attribute_is_untouched():
    record = _record(**_event("demo.event", route="/api/files/{name}", status=200))
    attributes = _json(record)["attributes"]
    assert attributes == {"event": "demo.event", "route": "/api/files/{name}", "status": 200}
    assert "route=/api/files/{name} status=200" in log_format.ConsoleFormatter().format(record)


def test_a_secret_key_inside_a_nested_attribute_is_masked():
    record = _record(**_event("demo.event", headers={"Authorization": "mock-secret-value", "accept": "json"}))
    assert _json(record)["attributes"]["headers"] == {"Authorization": "***", "accept": "json"}


def test_a_bearer_value_in_a_message_is_masked_in_both_formatters():
    record = _record("sent Authorization: Bearer mock-secret-value to host")
    assert _json(record)["body"] == "sent Authorization: Bearer *** to host"
    assert "mock-secret-value" not in log_format.ConsoleFormatter().format(record)


def test_a_bearer_value_in_an_old_style_argument_is_masked():
    record = _record("header=%s", args=("Bearer mock-secret-value",))
    assert _json(record)["body"] == "header=Bearer ***"


def test_a_token_pair_in_a_traceback_is_masked_in_both_formatters():
    exc_info = _raised("GET /x?token=mock-secret-value failed")
    record = _record("failed", logging.ERROR, exc_info=exc_info)
    attributes = _json(record)["attributes"]
    assert "mock-secret-value" not in attributes["exception.stacktrace"]
    assert "token=***" in attributes["exception.stacktrace"]
    assert attributes["exception.message"] == "GET /x?token=*** failed"
    assert "mock-secret-value" not in log_format.ConsoleFormatter().format(record)


def test_a_token_pair_in_a_message_keeps_the_text_around_it():
    record = _record("open ?token=mock-secret-value&page=2")
    assert _json(record)["body"] == "open ?token=***&page=2"


def test_the_exception_attribute_names_are_not_treated_as_secrets():
    line = _json(_record("failed", logging.ERROR, exc_info=_raised("mock failure")))
    assert "***" not in line["attributes"].values()


def test_severity_number_for_a_level_between_two_standard_ones_takes_the_lower():
    assert log_format.severity_number(25) == 9
    assert log_format.severity_number(0) == 5
