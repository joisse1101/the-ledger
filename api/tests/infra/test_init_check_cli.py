"""InitCheckCli with a fake `run`: the command it issues, the reports it accepts and how it answers each failure."""

import json
import subprocess
import sys
from pathlib import Path

import pytest
from log_events import events

from app.infra.init_check_cli import (
    CHECK_SCRIPT,
    CHECK_TIMEOUT_SECONDS,
    UNKNOWN,
    InitCheckCli,
    InitReport,
    ReportBlock,
)

SCRIPT = Path("/mock/check_init.py")
FOLDER = "/work/app"


class FakeRun:
    def __init__(self, answer):
        self.answer = answer
        self.calls: list[tuple[list[str], dict]] = []

    def __call__(self, command, **kwargs):
        self.calls.append((command, kwargs))
        if isinstance(self.answer, BaseException):
            raise self.answer
        returncode, stdout = self.answer
        return subprocess.CompletedProcess(command, returncode, stdout=stdout, stderr="error in /work/app")


def _report(command="opsx", status="up-to-date", blocks=()):
    return json.dumps({"command": command, "status": status, "blocks": list(blocks)})


def _cli(answer):
    run = FakeRun(answer)
    return InitCheckCli(run=run, script=SCRIPT), run


def test_the_script_lives_in_the_claude_skills_folder():
    assert CHECK_SCRIPT == Path.home() / ".claude" / "skills" / "jois-init-docs-templates" / "check" / "check_init.py"


def test_it_runs_the_script_with_the_backends_interpreter_in_the_folder():
    cli, run = _cli((0, _report()))

    cli.check(FOLDER, "opsx")

    command, kwargs = run.calls[0]
    assert command == [sys.executable, str(SCRIPT), FOLDER, "opsx"]
    assert kwargs["cwd"] == Path(FOLDER)
    assert kwargs["timeout"] == CHECK_TIMEOUT_SECONDS == 20
    assert "creationflags" in kwargs


@pytest.mark.parametrize("status", ["up-to-date", "outdated", "not-set-up", "not-applicable"])
def test_each_known_status_is_passed_through(status):
    cli, _ = _cli((0, _report(status=status)))

    assert cli.check(FOLDER, "opsx") == InitReport(status)


def test_blocks_are_passed_through_unchanged():
    blocks = [
        {"file": "CLAUDE.md", "section": None, "state": "stale"},
        {"file": "openspec/config.yaml", "section": "rules.tasks", "state": "missing"},
        {"file": "wiki/Home.md", "section": None, "state": "current"},
    ]
    cli, _ = _cli((0, _report(command="docs", status="outdated", blocks=blocks)))

    assert cli.check(FOLDER, "docs") == InitReport(
        "outdated",
        (
            ReportBlock("CLAUDE.md", None, "stale"),
            ReportBlock("openspec/config.yaml", "rules.tasks", "missing"),
            ReportBlock("wiki/Home.md", None, "current"),
        ),
    )


def test_a_report_for_another_command_is_unknown():
    cli, _ = _cli((0, _report(command="docs")))

    assert cli.check(FOLDER, "opsx") == InitReport(UNKNOWN)


def test_a_status_from_a_newer_toolkit_is_unknown():
    cli, _ = _cli((0, _report(status="needs-attention")))

    assert cli.check(FOLDER, "opsx") == InitReport(UNKNOWN)


@pytest.mark.parametrize(
    "blocks",
    [
        "not a list",
        ["not an object"],
        [{"file": 3, "section": None, "state": "stale"}],
        [{"file": "a", "section": 3, "state": "stale"}],
        [{"file": "a", "section": None, "state": "odd"}],
        [{"section": None, "state": "stale"}],
    ],
)
def test_malformed_blocks_are_unknown(blocks):
    report = json.dumps({"command": "opsx", "status": "outdated", "blocks": blocks})
    cli, _ = _cli((0, report))

    assert cli.check(FOLDER, "opsx") == InitReport(UNKNOWN)


@pytest.mark.parametrize("stdout", ["not json", "", "[]", '{"command": "opsx", "status": "outdated"}'])
def test_unreadable_output_is_unknown(stdout):
    cli, _ = _cli((0, stdout))

    assert cli.check(FOLDER, "opsx") == InitReport(UNKNOWN)


def test_a_nonzero_exit_is_unknown():
    cli, _ = _cli((2, ""))

    assert cli.check(FOLDER, "opsx") == InitReport(UNKNOWN)


def test_a_missing_interpreter_or_a_timeout_is_unknown():
    for error in (FileNotFoundError("mock"), subprocess.TimeoutExpired(cmd="check", timeout=20)):
        cli, _ = _cli(error)
        assert cli.check(FOLDER, "docs") == InitReport(UNKNOWN)


def test_available_follows_the_script_file(tmp_path):
    script = tmp_path / "check_init.py"

    assert InitCheckCli(script=script).available() is False
    script.write_text("", encoding="utf-8")
    assert InitCheckCli(script=script).available() is True


# ------------------------------------------------ the events a failure leaves


def test_a_nonzero_exit_logs_the_code_and_the_folder_name_only(logged):
    cli, _ = _cli((2, ""))

    cli.check(FOLDER, "opsx")

    assert events(logged) == [
        ("init_check.nonzero_exit", "WARNING", {"command": "opsx", "name": "app", "code": 2})
    ]
    assert FOLDER not in json.dumps(logged)
    assert "error in" not in json.dumps(logged)


def test_a_failure_to_run_logs_the_error_type_and_not_its_message(logged):
    timeout = subprocess.TimeoutExpired(cmd="check", timeout=20)
    for error in (OSError("mock-secret-message"), timeout):
        cli, _ = _cli(error)
        cli.check(FOLDER, "docs")

    assert events(logged) == [
        ("init_check.failed", "WARNING", {"command": "docs", "name": "app", "error_type": "OSError"}),
        ("init_check.failed", "WARNING", {"command": "docs", "name": "app", "error_type": "TimeoutExpired"}),
    ]
    assert "mock-secret-message" not in json.dumps(logged)
    assert FOLDER not in json.dumps(logged)


def test_an_unreadable_report_logs_one_event(logged):
    cli, _ = _cli((0, "not json"))

    cli.check(FOLDER, "opsx")

    assert events(logged) == [("init_check.unreadable_output", "WARNING", {"command": "opsx", "name": "app"})]


def test_a_valid_report_logs_nothing(logged):
    cli, _ = _cli((0, _report()))

    cli.check(FOLDER, "opsx")

    assert events(logged) == []
