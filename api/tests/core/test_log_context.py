import logging

import pytest

from app.core import log_context


@pytest.fixture
def captured():
    """Records sent to a throwaway logger that does not propagate."""
    records: list[logging.LogRecord] = []

    class _Collect(logging.Handler):
        def emit(self, record):
            records.append(record)

    logger = logging.getLogger("test_log_context")
    logger.setLevel(logging.DEBUG)
    logger.propagate = False
    handler = _Collect()
    logger.addHandler(handler)
    yield logger, records
    logger.removeHandler(handler)


def test_request_id_is_none_until_set_and_back_to_none_after_reset():
    assert log_context.get_request_id() is None
    token = log_context.set_request_id("a" * 32)
    assert log_context.get_request_id() == "a" * 32
    log_context.reset_request_id(token)
    assert log_context.get_request_id() is None


@pytest.mark.parametrize("value", ["0123456789abcdef0123456789abcdef", "f" * 32])
def test_valid_request_id_returns_a_32_lowercase_hex_string(value):
    assert log_context.valid_request_id(value) == value


@pytest.mark.parametrize(
    "value", [None, 12345, "", "abc", "0123456789ABCDEF0123456789ABCDEF", "0" * 33, "g" * 32, "0" * 32 + "\n"]
)
def test_valid_request_id_returns_none_for_anything_else(value):
    assert log_context.valid_request_id(value) is None


def test_reset_restores_the_outer_request_id():
    outer = log_context.set_request_id("1" * 32)
    inner = log_context.set_request_id("2" * 32)
    log_context.reset_request_id(inner)
    assert log_context.get_request_id() == "1" * 32
    log_context.reset_request_id(outer)


def test_attributes_named_name_and_level_log_without_error(captured):
    logger, records = captured
    log_context.log_event(logger, logging.INFO, "demo.event", "hello", name="mock-name", level="mock-level")
    assert len(records) == 1
    assert records[0].ledger_log["attributes"] == {"name": "mock-name", "level": "mock-level"}
    assert records[0].name == "test_log_context"
    assert records[0].levelno == logging.INFO


def test_event_name_message_and_attributes_reach_the_record(captured):
    logger, records = captured
    log_context.log_event(logger, logging.WARNING, "demo.event", "something happened", count=3, ok=True)
    record = records[0]
    assert record.levelno == logging.WARNING
    assert record.getMessage() == "something happened"
    assert record.ledger_log == {"event": "demo.event", "attributes": {"count": 3, "ok": True}}


def test_a_percent_sign_in_the_message_is_not_treated_as_a_format_string(captured):
    logger, records = captured
    log_context.log_event(logger, logging.INFO, "demo.event", "100% done %s")
    assert records[0].getMessage() == "100% done %s"


def test_exc_info_true_attaches_the_traceback_and_keeps_it_out_of_the_attributes(captured):
    logger, records = captured
    try:
        raise ValueError("mock failure")
    except ValueError:
        log_context.log_event(logger, logging.ERROR, "demo.failed", "it failed", exc_info=True, op="mock")
    record = records[0]
    exc_type, exc_value, _ = record.exc_info
    assert exc_type is ValueError
    assert str(exc_value) == "mock failure"
    assert record.ledger_log["attributes"] == {"op": "mock"}


def test_no_exc_info_leaves_the_record_without_an_exception(captured):
    logger, records = captured
    log_context.log_event(logger, logging.INFO, "demo.event", "fine")
    assert records[0].exc_info is None


def test_the_record_points_at_the_caller_not_at_log_event(captured):
    logger, records = captured
    log_context.log_event(logger, logging.INFO, "demo.event", "fine")
    assert records[0].funcName == "test_the_record_points_at_the_caller_not_at_log_event"
