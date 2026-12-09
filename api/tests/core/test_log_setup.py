import json
import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path

import pytest

from app.core import log_setup


def _lines(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def _ledger_handlers() -> list[logging.Handler]:
    return [h for h in logging.getLogger().handlers if getattr(h, log_setup._TAG, False)]


@pytest.fixture
def log_dir(tmp_path, monkeypatch) -> Path:
    folder = tmp_path / "logs-here"
    monkeypatch.setenv("LEDGER_LOG_DIR", str(folder))
    monkeypatch.delenv("LEDGER_LOG_LEVEL", raising=False)
    return folder


def test_writes_to_logs_folder_in_the_data_folder_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("LEDGER_LOG_DIR", raising=False)
    monkeypatch.delenv("LEDGER_LOG_LEVEL", raising=False)
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path / "data"))

    result = log_setup.configure("backend")
    logging.getLogger("t").info("hello")

    expected = tmp_path / "data" / ".ledger" / "logs" / "backend.jsonl"
    assert result.file == expected
    assert [line["body"] for line in _lines(expected)] == ["hello"]


def test_log_dir_setting_wins_over_the_data_folder(tmp_path, log_dir, monkeypatch):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path / "data"))

    result = log_setup.configure("terminal-host")
    logging.getLogger("t").info("hello")

    assert result.file == log_dir / "terminal-host.jsonl"
    assert (log_dir / "terminal-host.jsonl").is_file()
    assert not (tmp_path / "data" / ".ledger").exists()


def test_file_is_not_opened_until_the_first_record(log_dir):
    log_setup.configure("backend")

    assert not (log_dir / "backend.jsonl").exists()

    logging.getLogger("t").info("first")

    assert (log_dir / "backend.jsonl").is_file()


def test_limits_are_5_mb_and_5_backups():
    assert log_setup.MAX_BYTES == 5 * 1024 * 1024
    assert log_setup.BACKUP_COUNT == 5

    handler = RotatingFileHandler("unused.jsonl", maxBytes=log_setup.MAX_BYTES, backupCount=log_setup.BACKUP_COUNT, delay=True)
    assert (handler.maxBytes, handler.backupCount) == (5 * 1024 * 1024, 5)


def test_rotates_past_the_size_limit_and_keeps_five_older_files(log_dir, monkeypatch):
    monkeypatch.setattr(log_setup, "MAX_BYTES", 2000)
    log_setup.configure("backend")
    logger = logging.getLogger("t")

    for number in range(300):
        logger.info("line %03d %s", number, "x" * 60)
    log_setup.reset()

    names = sorted(p.name for p in log_dir.iterdir())
    assert names == ["backend.jsonl"] + [f"backend.jsonl.{n}" for n in range(1, 6)]
    assert all(p.stat().st_size <= 2000 + 500 for p in log_dir.iterdir())
    assert _lines(log_dir / "backend.jsonl")[-1]["body"].startswith("line 299")


def test_second_configure_leaves_one_handler_of_each_kind(log_dir):
    log_setup.configure("backend")
    log_setup.configure("backend")

    handlers = _ledger_handlers()
    assert sum(isinstance(h, RotatingFileHandler) for h in handlers) == 1
    assert sum(not isinstance(h, RotatingFileHandler) for h in handlers) == 1

    logging.getLogger("t").info("once")
    assert [line["body"] for line in _lines(log_dir / "backend.jsonl")] == ["once"]


def test_reset_removes_and_closes_the_handlers_and_restores_the_root_level(log_dir):
    root = logging.getLogger()
    before = root.level
    log_setup.configure("backend")
    logging.getLogger("t").info("open the file")
    file_handler = next(h for h in _ledger_handlers() if isinstance(h, RotatingFileHandler))

    log_setup.reset()

    assert _ledger_handlers() == []
    assert file_handler.stream is None
    assert root.level == before


def test_reset_leaves_handlers_it_did_not_add(log_dir):
    other = logging.NullHandler()
    logging.getLogger().addHandler(other)
    try:
        log_setup.configure("backend")
        log_setup.reset()
        assert other in logging.getLogger().handlers
    finally:
        logging.getLogger().removeHandler(other)


def test_info_is_the_default_level_and_hides_debug_polls(log_dir):
    result = log_setup.configure("backend")
    logger = logging.getLogger("t")

    logger.debug("poll")
    logger.info("change")

    assert result.level == "INFO"
    assert [line["body"] for line in _lines(log_dir / "backend.jsonl")] == ["change"]


def test_debug_level_shows_debug_lines_in_the_file(log_dir, monkeypatch):
    monkeypatch.setenv("LEDGER_LOG_LEVEL", "DEBUG")

    result = log_setup.configure("backend")
    logging.getLogger("t").debug("poll")

    assert result.level == "DEBUG"
    assert [line["body"] for line in _lines(log_dir / "backend.jsonl")] == ["poll"]


def test_level_name_is_case_insensitive(log_dir, monkeypatch):
    monkeypatch.setenv("LEDGER_LOG_LEVEL", " warning ")

    result = log_setup.configure("backend")
    logging.getLogger("t").info("hidden")
    logging.getLogger("t").warning("shown")

    assert result.level == "WARNING"
    assert [line["body"] for line in _lines(log_dir / "backend.jsonl")] == ["shown"]


def test_level_applies_to_the_console_too(log_dir, monkeypatch, capsys):
    monkeypatch.setenv("LEDGER_LOG_LEVEL", "ERROR")

    log_setup.configure("backend")
    logging.getLogger("t").warning("quiet")
    logging.getLogger("t").error("loud")

    err = capsys.readouterr().err
    assert "quiet" not in err
    assert "loud" in err


def test_bad_level_falls_back_to_info_with_one_warning_line(log_dir, monkeypatch, capsys):
    monkeypatch.setenv("LEDGER_LOG_LEVEL", "loud")

    result = log_setup.configure("backend")
    logging.getLogger("t").debug("hidden")

    assert result.level == "INFO"
    lines = _lines(log_dir / "backend.jsonl")
    assert len(lines) == 1
    assert lines[0]["severity_text"] == "WARNING"
    assert "not understood" in lines[0]["body"]
    assert lines[0]["attributes"]["value"] == "loud"
    assert capsys.readouterr().err.count("not understood") == 1


def test_log_folder_that_is_a_file_falls_back_to_the_console(tmp_path, monkeypatch, capsys):
    blocker = tmp_path / "not-a-folder"
    blocker.write_text("in the way", encoding="utf-8")
    monkeypatch.setenv("LEDGER_LOG_DIR", str(blocker))
    monkeypatch.delenv("LEDGER_LOG_LEVEL", raising=False)

    result = log_setup.configure("backend")
    logging.getLogger("t").info("still logged")

    assert result.file is None
    assert not any(isinstance(h, RotatingFileHandler) for h in _ledger_handlers())
    err = capsys.readouterr().err
    assert err.count("WARNING") == 1
    assert "still logged" in err
    assert blocker.read_text(encoding="utf-8") == "in the way"


def test_uvicorns_duplicate_exception_record_is_dropped_from_console_and_file(log_dir, capsys):
    log_setup.configure("backend")
    uvicorn_error = logging.getLogger("uvicorn.error")

    # uvicorn 0.56 logs this text plus a newline, with the exception attached.
    try:
        raise RuntimeError("mock failure")
    except RuntimeError:
        uvicorn_error.error("Exception in ASGI application\n", exc_info=True)
    uvicorn_error.error("Some other uvicorn error")

    assert [line["body"] for line in _lines(log_dir / "backend.jsonl")] == ["Some other uvicorn error"]
    err = capsys.readouterr().err
    assert "Exception in ASGI application" not in err
    assert "Some other uvicorn error" in err


def test_the_uvicorn_filter_matches_the_prefix_only_on_the_uvicorn_error_logger():
    uvicorn_filter = log_setup.DropUvicornDuplicate()

    def record(name: str, message: str) -> logging.LogRecord:
        return logging.LogRecord(name, logging.ERROR, __file__, 1, message, None, None)

    assert not uvicorn_filter.filter(record("uvicorn.error", "Exception in ASGI application\n"))
    assert not uvicorn_filter.filter(record("uvicorn.error", "Exception in ASGI application"))
    assert uvicorn_filter.filter(record("uvicorn.error", "Error loading ASGI app"))
    assert uvicorn_filter.filter(record("uvicorn.error", "An Exception in ASGI application happened"))
    assert uvicorn_filter.filter(record("ledger.request", "Exception in ASGI application\n"))


def test_the_uvicorn_filter_lives_on_our_handlers_so_reset_removes_it(log_dir):
    log_setup.configure("backend")

    handlers = _ledger_handlers()
    assert handlers
    assert all(any(isinstance(f, log_setup.DropUvicornDuplicate) for f in h.filters) for h in handlers)

    log_setup.reset()
    log_setup.configure("backend")

    assert all(len(h.filters) == 1 for h in _ledger_handlers())


def test_log_folder_under_a_file_falls_back_to_the_console(tmp_path, monkeypatch):
    blocker = tmp_path / "not-a-folder"
    blocker.write_text("in the way", encoding="utf-8")
    monkeypatch.setenv("LEDGER_LOG_DIR", str(blocker / "logs"))

    result = log_setup.configure("backend")

    assert result.file is None
    assert len(_ledger_handlers()) == 1
