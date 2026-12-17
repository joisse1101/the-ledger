import json
import os
import subprocess

import pytest
from log_events import events

from app.infra.git_changes import EMPTY_TREE, GIT_CHANGES_TIMEOUT_SECONDS, _git, rev_parse_head


def _run_git(repo, *args):
    subprocess.run(
        ["git", "-c", "user.name=testuser", "-c", "user.email=testuser@example.com", *args],
        cwd=repo, check=True, capture_output=True,
    )


def _head(repo):
    return subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True, text=True
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path):
    folder = tmp_path / "repo"
    folder.mkdir()
    _run_git(folder, "init")
    (folder / "a.txt").write_text("one\n")
    _run_git(folder, "add", ".")
    _run_git(folder, "commit", "-m", "first")
    return folder


def test_rev_parse_head_gives_the_commit_of_a_repo_with_commits(repo):
    head = rev_parse_head(str(repo))

    assert head == _head(repo)
    assert len(head) in (40, 64)


def test_rev_parse_head_follows_a_new_commit(repo):
    (repo / "b.txt").write_text("two\n")
    _run_git(repo, "add", ".")
    _run_git(repo, "commit", "-m", "second")

    assert rev_parse_head(str(repo)) == _head(repo)


def test_a_folder_that_is_not_a_repo_gives_none(tmp_path):
    assert rev_parse_head(str(tmp_path)) is None


def test_a_folder_that_does_not_exist_gives_none_and_no_error(tmp_path):
    assert rev_parse_head(str(tmp_path / "gone")) is None


def test_a_repo_with_no_commit_gives_none(tmp_path):
    folder = tmp_path / "empty"
    folder.mkdir()
    _run_git(folder, "init")

    assert rev_parse_head(str(folder)) is None


def test_a_timeout_gives_none_uses_the_five_second_limit_and_logs_the_folder_name_only(repo, logged):
    seen = {}

    def slow_run(command, **kwargs):
        seen.update(kwargs)
        raise subprocess.TimeoutExpired(command, kwargs["timeout"])

    assert rev_parse_head(str(repo), run=slow_run) is None
    assert seen["timeout"] == GIT_CHANGES_TIMEOUT_SECONDS == 5
    assert events(logged) == [
        ("git_changes.timeout", "WARNING", {"name": "repo", "timeout_seconds": GIT_CHANGES_TIMEOUT_SECONDS})
    ]
    assert str(repo.parent) not in json.dumps(logged)


def test_git_missing_gives_none_and_logs_the_error_type_only(repo, logged):
    def no_git(command, **kwargs):
        raise FileNotFoundError("git at a-distinctive-place")

    assert rev_parse_head(str(repo), run=no_git) is None
    assert events(logged) == [("git_changes.git_failed", "WARNING", {"name": "repo", "error_type": "FileNotFoundError"})]
    assert "a-distinctive-place" not in json.dumps(logged)


def test_output_that_is_not_a_hash_gives_none(repo):
    def odd(command, **kwargs):
        return subprocess.CompletedProcess(command, 0, stdout=b"--output=x\n", stderr=b"")

    assert rev_parse_head(str(repo), run=odd) is None


def test_every_git_call_is_hardened_against_the_folders_own_config(repo, monkeypatch):
    monkeypatch.setenv("GIT_EXTERNAL_DIFF", "evil")
    seen = {}

    def spy(command, **kwargs):
        seen["command"] = command
        seen.update(kwargs)
        return subprocess.CompletedProcess(command, 0, stdout=b"", stderr=b"")

    _git(str(repo), ["status"], run=spy)

    command = seen["command"]
    assert command[:5] == ["git", "--no-pager", "-C", str(repo), "-c"]
    for option in ("core.fsmonitor=false", f"core.hooksPath={os.devnull}", "diff.external=",
                   f"--attr-source={EMPTY_TREE}", "--literal-pathspecs"):
        assert option in command
    assert command[-1] == "status"
    env = seen["env"]
    assert "GIT_EXTERNAL_DIFF" not in env
    assert (env["GIT_OPTIONAL_LOCKS"], env["GIT_TERMINAL_PROMPT"], env["GIT_PAGER"]) == ("0", "0", "cat")
    assert seen["text"] is False and seen["capture_output"] is True and seen["timeout"] == 5


def test_a_repo_hook_config_cannot_run_through_the_hardened_call(repo, tmp_path):
    marker = tmp_path / "ran.txt"
    _run_git(repo, "config", "core.fsmonitor", f"echo x > {marker}")

    assert rev_parse_head(str(repo)) is not None
    assert not marker.exists()


def test_the_installed_git_accepts_the_attr_source_option(repo):
    assert _git(str(repo), ["status", "--porcelain"]) == b""

