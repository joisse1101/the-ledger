"""GitWorktrees against a throwaway repo built under pytest's base temp, plus a fake `run` for the odd failures."""

import json
import subprocess

import pytest

from app.infra.git_worktree import GIT_TIMEOUT_SECONDS, GitWorktreeError, GitWorktrees
from log_events import events


def _git(repo, *args):
    identity = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]
    subprocess.run(["git", "-C", str(repo), *identity, *args], check=True, capture_output=True, text=True)


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "app"
    root.mkdir()
    _git(root, "init", "-q")
    _git(root, "commit", "-q", "--allow-empty", "-m", "first")
    return root


def test_add_creates_the_folder_on_a_new_branch(repo):
    path = repo / ".trees" / "stop-print"

    GitWorktrees().add(str(repo), str(path), "fix/stop-print")

    assert (path / ".git").is_file()
    assert GitWorktrees().branch_exists(str(repo), "fix/stop-print")


def test_a_missing_branch_does_not_exist(repo):
    assert GitWorktrees().branch_exists(str(repo), "fix/none") is False


def test_a_failing_add_raises_with_gits_message(repo):
    path = repo / ".trees" / "one"
    GitWorktrees().add(str(repo), str(path), "fix/one")

    with pytest.raises(GitWorktreeError) as err:
        GitWorktrees().add(str(repo), str(repo / ".trees" / "two"), "fix/one")

    assert "fix/one" in str(err.value)
    assert not (repo / ".trees" / "two").exists()


def test_a_failed_add_logs_the_exit_code_and_the_full_path_and_not_gits_text(logged):
    stderr = "fatal: a distinctive git complaint about C:\\somewhere\\private"
    run = FakeRun(subprocess.CompletedProcess([], 128, stdout="", stderr=stderr))

    with pytest.raises(GitWorktreeError):
        GitWorktrees(run=run).add("C:\\repos\\app", "C:\\repos\\app\\.trees\\x", "fix/x")

    assert events(logged) == [
        ("git_worktree.add_failed", "WARNING", {"code": 128, "path": "C:\\repos\\app\\.trees\\x"})
    ]
    assert "distinctive git complaint" not in json.dumps(logged)


def test_a_successful_add_logs_nothing(logged):
    run = FakeRun(subprocess.CompletedProcess([], 0, stdout="", stderr=""))

    GitWorktrees(run=run).add("C:\\repos\\app", "C:\\repos\\app\\.trees\\x", "fix/x")

    assert logged == []


def test_add_in_a_missing_folder_raises(tmp_path):
    gone = tmp_path / "gone"

    with pytest.raises(GitWorktreeError):
        GitWorktrees().add(str(gone), str(gone / ".trees" / "x"), "fix/x")


class FakeRun:
    def __init__(self, outcome):
        self.outcome = outcome
        self.calls: list[tuple[list[str], dict]] = []

    def __call__(self, command, **kwargs):
        self.calls.append((command, kwargs))
        if isinstance(self.outcome, BaseException):
            raise self.outcome
        return self.outcome


def test_add_runs_git_as_an_argument_list_with_a_timeout():
    run = FakeRun(subprocess.CompletedProcess([], 0, stdout="", stderr=""))

    GitWorktrees(run=run).add("C:\\repos\\app", "C:\\repos\\app\\.trees\\x", "fix/x")

    command, kwargs = run.calls[0]
    assert command == ["git", "-C", "C:\\repos\\app", "worktree", "add", "C:\\repos\\app\\.trees\\x", "-b", "fix/x"]
    assert kwargs["timeout"] == GIT_TIMEOUT_SECONDS
    assert not kwargs.get("shell")


def test_a_timeout_is_reported():
    run = FakeRun(subprocess.TimeoutExpired(["git"], GIT_TIMEOUT_SECONDS))

    with pytest.raises(GitWorktreeError, match="did not finish"):
        GitWorktrees(run=run).add("r", "p", "b")


def test_a_missing_git_binary_is_reported():
    with pytest.raises(GitWorktreeError, match="could not run git"):
        GitWorktrees(run=FakeRun(FileNotFoundError("git"))).add("r", "p", "b")


def test_an_unexpected_exit_while_checking_a_branch_raises():
    run = FakeRun(subprocess.CompletedProcess([], 128, stdout="", stderr="fatal: not a git repository"))

    with pytest.raises(GitWorktreeError, match="not a git repository"):
        GitWorktrees(run=run).branch_exists("r", "fix/x")
