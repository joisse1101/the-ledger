"""The host client's log file: what the host writes while starting is kept, bounded and named in the error.

No real host starts: the process spawner is a fake, and the ledger folder is a pytest temp folder.
"""

from __future__ import annotations

import asyncio
import io
import json
import subprocess
import sys
from pathlib import Path

import pytest
from log_events import named

from app.core.terminal_host import HOST_LOG_MAX_BYTES, HOST_LOG_NAME, HOST_LOG_ROTATED_NAME
from app.infra.terminal_host_client import TerminalHostClient, TerminalHostUnavailableError

SEPARATOR = "--- terminal host start"


class RecordingSpawn:
    """A spawner that records its keyword arguments and starts nothing."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.stdout_was_open: list[bool] = []

    def __call__(self, command, **kwargs):
        self.calls.append(kwargs)
        stdout = kwargs["stdout"]
        self.stdout_was_open.append(isinstance(stdout, io.IOBase) and not stdout.closed)
        stdout.write(b"host output\n")
        return object()


def client_for(ledger: Path, spawn, **kwargs) -> TerminalHostClient:
    return TerminalHostClient(ledger, spawn=spawn, start_timeout=0.2, poll_seconds=0.02, **kwargs)


def test_the_host_gets_the_log_as_stdout_and_stdout_as_stderr(tmp_path):
    ledger = tmp_path / "ledger"  # missing: the first ever start creates it
    spawn = RecordingSpawn()

    client_for(ledger, spawn)._start_host()

    kwargs = spawn.calls[0]
    assert spawn.stdout_was_open == [True]
    assert Path(kwargs["stdout"].name) == ledger / HOST_LOG_NAME
    assert kwargs["stderr"] == subprocess.STDOUT
    assert kwargs["stdout"].closed  # the client's own handle is closed once the process has started


def test_each_start_adds_a_separator_line_to_the_log(tmp_path):
    client = client_for(tmp_path, RecordingSpawn())

    client._start_host()
    client._start_host()

    lines = (tmp_path / HOST_LOG_NAME).read_text(encoding="utf-8").splitlines()
    assert [line.startswith(SEPARATOR) for line in lines] == [True, False, True, False]
    assert lines[1] == "host output"


def test_a_log_over_the_limit_becomes_the_dot_one_file_and_a_new_log_starts(tmp_path):
    (tmp_path / HOST_LOG_NAME).write_bytes(b"x" * (2 * 1024 * 1024))
    (tmp_path / HOST_LOG_ROTATED_NAME).write_bytes(b"older")

    client_for(tmp_path, RecordingSpawn())._start_host()

    assert (tmp_path / HOST_LOG_ROTATED_NAME).stat().st_size == 2 * 1024 * 1024
    assert (tmp_path / HOST_LOG_NAME).stat().st_size < 1024
    assert (tmp_path / HOST_LOG_NAME).read_text(encoding="utf-8").startswith(SEPARATOR)


def test_a_log_under_the_limit_is_kept(tmp_path):
    (tmp_path / HOST_LOG_NAME).write_bytes(b"y" * HOST_LOG_MAX_BYTES)

    client_for(tmp_path, RecordingSpawn())._start_host()

    assert not (tmp_path / HOST_LOG_ROTATED_NAME).exists()
    assert (tmp_path / HOST_LOG_NAME).read_bytes().startswith(b"y" * HOST_LOG_MAX_BYTES)


def test_a_log_that_cannot_be_renamed_does_not_stop_the_start(tmp_path, monkeypatch, logged):
    (tmp_path / HOST_LOG_NAME).write_bytes(b"x" * (HOST_LOG_MAX_BYTES + 1))

    def locked(*_args):
        raise PermissionError("in use by another process")

    monkeypatch.setattr("app.infra.terminal_host_client.os.replace", locked)
    spawn = RecordingSpawn()

    client_for(tmp_path, spawn)._start_host()

    assert len(spawn.calls) == 1
    assert not (tmp_path / HOST_LOG_ROTATED_NAME).exists()
    assert [(line["severity_text"], line["attributes"]) for line in named(logged, "terminal_host.log_not_rotated")] == [
        ("WARNING", {"event": "terminal_host.log_not_rotated", "log_file": HOST_LOG_NAME, "error_type": "PermissionError"})
    ]
    assert "in use by another process" not in json.dumps(logged)


def test_a_start_that_times_out_names_the_log_without_a_path_and_logs_its_tail(tmp_path, logged):
    ledger = tmp_path / "ledger"
    client = client_for(ledger, RecordingSpawn())

    with pytest.raises(TerminalHostUnavailableError) as err:
        asyncio.run(client.ensure_host())

    message = str(err.value)
    assert HOST_LOG_NAME in message and ".ledger" in message
    assert str(tmp_path) not in message and "\\" not in message and "/" not in message
    (timeout,) = named(logged, "terminal_host.start_timeout")
    assert timeout["severity_text"] == "ERROR"
    assert "host output" in timeout["attributes"]["log_tail"]
    assert timeout["attributes"]["log_file"] == HOST_LOG_NAME


def test_the_logged_tail_is_the_last_4_kib_of_the_log(tmp_path, logged):
    ledger = tmp_path / "ledger"
    ledger.mkdir()
    (ledger / HOST_LOG_NAME).write_bytes(b"old-" * 5000)
    client = client_for(ledger, RecordingSpawn())

    with pytest.raises(TerminalHostUnavailableError):
        asyncio.run(client.ensure_host())

    tail = named(logged, "terminal_host.start_timeout")[0]["attributes"]["log_tail"]
    assert tail.endswith("host output\n") and len(tail) <= 4096


def test_a_host_that_crashes_while_importing_leaves_its_traceback_in_the_log(tmp_path):
    def crashing_spawn(_command, **kwargs):
        process = subprocess.Popen(
            [sys.executable, "-c", "import a_module_that_does_not_exist"],
            stdin=kwargs["stdin"], stdout=kwargs["stdout"], stderr=kwargs["stderr"],
        )
        process.wait(timeout=60)
        return process

    client = client_for(tmp_path, crashing_spawn)

    with pytest.raises(TerminalHostUnavailableError):
        asyncio.run(client.ensure_host())

    log_text = (tmp_path / HOST_LOG_NAME).read_text(encoding="utf-8")
    assert "Traceback" in log_text
    assert "ModuleNotFoundError" in log_text and "a_module_that_does_not_exist" in log_text
