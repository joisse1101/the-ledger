"""ClaudeCli with a fake `run`: the real `claude` is never started."""

import subprocess

import pytest

from app.infra import claude_cli
from app.infra.claude_cli import ClaudeCli, ClaudeRunFailed
from app.infra.no_window import NO_WINDOW


@pytest.fixture(autouse=True)
def data_dir(monkeypatch, tmp_path):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path))


class Fake:
    def __init__(self, result=None, error=None):
        self.result, self.error, self.calls = result, error, []

    def __call__(self, args, **kwargs):
        self.calls.append((args, kwargs))
        if self.error:
            raise self.error
        return self.result


def done(code=0, out="a summary\n", err=""):
    return subprocess.CompletedProcess(["claude"], code, out, err)


def cli(run, found="C:/bin/claude.exe"):
    return ClaudeCli(run=run, which=lambda name: found)


def test_the_command_has_the_headless_flags_and_never_bare():
    run = Fake(done())
    assert cli(run).ask("hello") == "a summary"
    args, kwargs = run.calls[0]
    assert args[:4] == ["C:/bin/claude.exe", "-p", "--model", "haiku"]
    assert "--disable-slash-commands" in args and "--strict-mcp-config" in args
    assert args[args.index("--allowedTools") + 1] == ""
    assert "--bare" not in args
    assert kwargs["input"] == "hello"
    assert kwargs["creationflags"] == NO_WINDOW


@pytest.mark.parametrize("model", ["haiku", "sonnet"])
def test_the_model_asked_for_is_the_model_on_the_command_line(model):
    run = Fake(done())
    cli(run).ask("hello", model=model)
    args = run.calls[0][0]
    assert args[args.index("--model") + 1] == model


def test_it_runs_in_the_headless_folder_with_the_marker(tmp_path):
    run = Fake(done())
    cli(run).ask("x")
    kwargs = run.calls[0][1]
    assert kwargs["cwd"] == str(tmp_path / ".ledger" / "summariser")
    assert (tmp_path / ".ledger" / "summariser").is_dir()
    assert kwargs["env"]["LEDGER_HEADLESS"] == "1"


def test_a_missing_claude_is_a_failure():
    with pytest.raises(ClaudeRunFailed, match="not found"):
        cli(Fake(done()), found=None).ask("x")


def test_a_non_zero_exit_is_a_failure_with_a_short_reason():
    with pytest.raises(ClaudeRunFailed, match="Sign in") as err:
        cli(Fake(done(code=1, out="", err="not logged in " * 50))).ask("x")
    assert len(str(err.value)) < 400


@pytest.mark.parametrize("error", [subprocess.TimeoutExpired("claude", 1), FileNotFoundError("x")])
def test_a_timeout_or_os_error_is_a_failure(error):
    with pytest.raises(ClaudeRunFailed):
        cli(Fake(error=error)).ask("x")


def test_empty_output_is_a_failure():
    with pytest.raises(ClaudeRunFailed, match="no summary"):
        cli(Fake(done(out="  \n"))).ask("x")
