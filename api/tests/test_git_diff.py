import subprocess

import pytest

from app.infra.git_diff import GIT_DIFF_TIMEOUT_SECONDS, DiffStat, diff_stat


def _git(repo, *args):
    subprocess.run(
        ["git", "-c", "user.name=testuser", "-c", "user.email=testuser@example.com", *args],
        cwd=repo, check=True, capture_output=True,
    )


@pytest.fixture
def repo(tmp_path):
    folder = tmp_path / "repo"
    folder.mkdir()
    _git(folder, "init")
    (folder / "a.txt").write_text("one\ntwo\nthree\n")
    (folder / "b.txt").write_text("keep\n")
    _git(folder, "add", ".")
    _git(folder, "commit", "-m", "first")
    return folder


def test_counts_files_added_and_removed_lines_of_an_edit(repo):
    (repo / "a.txt").write_text("one\nthree\nfour\nfive\n")
    (repo / "b.txt").write_text("")

    assert diff_stat(str(repo)) == DiffStat(files=2, added=2, removed=2)


def test_counts_staged_edits_too(repo):
    (repo / "a.txt").write_text("one\ntwo\nthree\nfour\n")
    _git(repo, "add", "a.txt")

    assert diff_stat(str(repo)) == DiffStat(files=1, added=1, removed=0)


def test_a_clean_tree_gives_zeros_not_none(repo):
    assert diff_stat(str(repo)) == DiffStat(files=0, added=0, removed=0)


def test_a_folder_that_is_not_a_git_work_tree_gives_none(tmp_path):
    assert diff_stat(str(tmp_path)) is None


def test_a_timeout_gives_none_and_uses_the_five_second_limit(repo):
    seen = {}

    def slow_run(command, **kwargs):
        seen.update(kwargs)
        raise subprocess.TimeoutExpired(command, kwargs["timeout"])

    assert diff_stat(str(repo), run=slow_run) is None
    assert seen["timeout"] == GIT_DIFF_TIMEOUT_SECONDS == 5


def test_git_missing_gives_none(repo):
    def no_git(command, **kwargs):
        raise FileNotFoundError("git")

    assert diff_stat(str(repo), run=no_git) is None
