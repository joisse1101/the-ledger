import json
import os
import stat
import subprocess

import pytest
from log_events import events

from app.infra import git_changes
from app.infra.git_changes import (
    EMPTY_TREE,
    GIT_CHANGES_TIMEOUT_SECONDS,
    MAX_CHANGED_FILES,
    MAX_DIFF_BYTES,
    MAX_DIFF_LINES,
    DiffOutcome,
    _git,
    changed_files,
    file_diff,
    rev_parse_head,
)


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
    (folder / "a.txt").write_bytes(b"one\n")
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


def test_is_work_tree_is_true_for_a_repo_even_with_no_commit(repo, tmp_path):
    empty = tmp_path / "empty"
    empty.mkdir()
    _run_git(empty, "init")

    assert git_changes.is_work_tree(str(repo)) is True
    assert git_changes.is_work_tree(str(empty)) is True


def test_is_work_tree_is_false_for_a_plain_or_missing_folder(tmp_path):
    assert git_changes.is_work_tree(str(tmp_path)) is False
    assert git_changes.is_work_tree(str(tmp_path / "gone")) is False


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
    monkeypatch.setenv("GIT_DIR", "elsewhere")
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", "core.pager")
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
    assert f"core.attributesFile={os.devnull}" in command
    for name in ("GIT_EXTERNAL_DIFF", "GIT_DIR", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0"):
        assert name not in env
    assert (env["GIT_OPTIONAL_LOCKS"], env["GIT_TERMINAL_PROMPT"], env["GIT_PAGER"]) == ("0", "0", "cat")
    assert (env["GIT_CONFIG_NOSYSTEM"], env["GIT_CONFIG_GLOBAL"], env["GIT_ATTR_NOSYSTEM"]) == ("1", os.devnull, "1")
    assert seen["text"] is False and seen["capture_output"] is True and seen["timeout"] == 5


def test_a_git_dir_in_the_parent_environment_does_not_redirect_the_reads(repo, tmp_path, monkeypatch):
    other = tmp_path / "other"
    other.mkdir()
    _run_git(other, "init")
    (other / "x.txt").write_text("x\n")
    _run_git(other, "add", ".")
    _run_git(other, "commit", "-m", "other")
    head = _head(repo)
    (repo / "new.txt").write_text("n\n")
    monkeypatch.setenv("GIT_DIR", str(other / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other))

    assert rev_parse_head(str(repo)) == head
    result = changed_files(str(repo), head)
    assert [f.path for f in result.files] == ["new.txt"]


def test_a_handle_that_is_not_a_regular_file_is_not_read(tmp_path, monkeypatch):
    target = tmp_path / "f.txt"
    target.write_bytes(b"secret\n")
    real_fstat = os.fstat

    def fake_fstat(fd):
        info = real_fstat(fd)
        return os.stat_result((stat.S_IFIFO | 0o600, *tuple(info)[1:]))

    monkeypatch.setattr(os, "fstat", fake_fstat)

    with pytest.raises(OSError):
        git_changes._read_prefix(target, 100)
    entry = git_changes._untracked_entry(str(tmp_path), "f.txt", False)
    assert entry.binary is True and entry.added is None


def test_a_repo_hook_config_cannot_run_through_the_hardened_call(repo, tmp_path):
    marker = tmp_path / "ran.txt"
    _run_git(repo, "config", "core.fsmonitor", f"echo x > {marker}")

    assert rev_parse_head(str(repo)) is not None
    assert not marker.exists()


def test_the_installed_git_accepts_the_attr_source_option(repo):
    assert _git(str(repo), ["status", "--porcelain"]) == b""



# --- changed_files and file_diff ---


def _w(path, text):
    path.write_bytes(text.encode())


def _entries(repo, base):
    result = changed_files(str(repo), base)
    assert result is not None
    return {f.path: f for f in result.files}


def _commit_all(repo, message="next"):
    _run_git(repo, "add", ".")
    _run_git(repo, "commit", "-m", message)


def _lines(diff):
    return [(line.kind, line.old_no, line.new_no, line.text) for hunk in diff.hunks for line in hunk]


def test_an_edit_is_listed_with_its_counts_and_is_not_committed(repo):
    base = _head(repo)
    _w(repo / "a.txt", "uno\ntwo\nthree\n")

    entry = _entries(repo, base)["a.txt"]

    assert (entry.added, entry.deleted, entry.binary, entry.committed) == (3, 1, False, False)


def test_a_one_line_edit_in_a_crlf_work_tree_shows_only_that_line(repo):
    """The user's core.autocrlf is not read, so a work tree checked out with CRLF must not look all changed."""
    (repo / "lines.txt").write_bytes(b"one\ntwo\nthree\n")
    (repo / "same.txt").write_bytes(b"one\ntwo\n")
    _commit_all(repo)
    base = _head(repo)
    (repo / "lines.txt").write_bytes(b"one\r\nTWO\r\nthree\r\n")
    (repo / "same.txt").write_bytes(b"one\r\ntwo\r\n")

    listed = changed_files(str(repo), base).files
    diff = file_diff(str(repo), base, "lines.txt")

    assert [(file.path, file.added, file.deleted) for file in listed] == [("lines.txt", 1, 1)]
    assert [(line.kind, line.text) for hunk in diff.hunks for line in hunk] == [
        ("context", "one"), ("removed", "two"), ("added", "TWO"), ("context", "three"),
    ]


def test_an_untracked_crlf_file_has_no_carriage_return_in_its_lines(repo):
    (repo / "new.txt").write_bytes(b"x\r\ny\r\n")

    diff = file_diff(str(repo), _head(repo), "new.txt")

    assert [line.text for hunk in diff.hunks for line in hunk] == ["x", "y"]


def test_a_staged_empty_file_is_still_listed(repo):
    base = _head(repo)
    (repo / "empty.txt").write_bytes(b"")
    _run_git(repo, "add", "empty.txt")

    assert [(file.path, file.added, file.deleted) for file in changed_files(str(repo), base).files] == [("empty.txt", 0, 0)]


def test_a_clean_tree_lists_nothing(repo):
    result = changed_files(str(repo), _head(repo))

    assert result is not None and result.files == () and result.truncated is False


def test_a_file_committed_and_then_edited_again_is_committed(repo):
    base = _head(repo)
    _w(repo / "a.txt", "one\ntwo\n")
    _commit_all(repo)
    _w(repo / "a.txt", "one\ntwo\nthree\n")

    entry = _entries(repo, base)["a.txt"]

    assert (entry.added, entry.deleted, entry.committed) == (2, 0, True)


def test_a_new_untracked_file_counts_all_its_lines_as_added(repo):
    base = _head(repo)
    _w(repo / "new.txt", "x\ny\nz")

    entry = _entries(repo, base)["new.txt"]

    assert (entry.added, entry.deleted, entry.binary, entry.committed) == (3, 0, False, False)


def test_an_ignored_untracked_file_is_not_listed(repo):
    _w(repo / ".gitignore", "skip.txt\n")
    _commit_all(repo)
    base = _head(repo)
    _w(repo / "skip.txt", "x\n")

    assert _entries(repo, base) == {}


def test_a_deleted_file_is_listed_with_its_lines_deleted(repo):
    base = _head(repo)
    (repo / "a.txt").unlink()

    entry = _entries(repo, base)["a.txt"]

    assert (entry.added, entry.deleted, entry.binary) == (0, 1, False)


def test_a_binary_file_has_no_counts(repo):
    base = _head(repo)
    (repo / "tracked.bin").write_bytes(b"\0\1\2")
    _run_git(repo, "add", "tracked.bin")
    (repo / "loose.bin").write_bytes(b"ab\0cd")

    entries = _entries(repo, base)

    for name in ("tracked.bin", "loose.bin"):
        assert (entries[name].added, entries[name].deleted, entries[name].binary) == (None, None, True)


def test_more_than_the_cap_is_truncated_to_the_cap(repo):
    base = _head(repo)
    for number in range(MAX_CHANGED_FILES + 5):
        _w(repo / f"f{number:03}.txt", "x\n")

    result = changed_files(str(repo), base)

    assert len(result.files) == MAX_CHANGED_FILES == 200 and result.truncated is True


def test_a_folder_that_is_not_a_repo_gives_none(tmp_path):
    assert changed_files(str(tmp_path), "a" * 40) is None
    assert file_diff(str(tmp_path), "a" * 40, "a.txt").outcome is DiffOutcome.FAILED


def test_a_base_that_is_not_a_commit_hash_never_reaches_git(repo):
    calls = []

    def spy(command, **kwargs):
        calls.append(command)
        raise AssertionError("git must not run")

    for bad in ("--output=x", "HEAD", "", None):
        assert changed_files(str(repo), bad, run=spy) is None
        assert file_diff(str(repo), bad, "a.txt", run=spy).outcome is DiffOutcome.FAILED
    assert calls == []


def test_a_repo_with_no_head_to_compare_gives_none(repo):
    assert changed_files(str(repo), "a" * 40) is None


def test_a_replaced_line_has_old_and_new_numbers(repo):
    base = _head(repo)
    _w(repo / "a.txt", "ONE\n")

    diff = file_diff(str(repo), base, "a.txt")

    assert diff.outcome is DiffOutcome.OK and diff.binary is False and diff.truncated is False
    assert _lines(diff) == [("removed", 1, None, "one"), ("added", None, 1, "ONE")]


def test_a_hunk_with_several_changes_numbers_every_line(repo):
    _w(repo / "a.txt", "".join(f"line{n}\n" for n in range(1, 11)))
    _commit_all(repo)
    base = _head(repo)
    _w(repo / "a.txt", 
        "".join(f"line{n}\n" for n in range(1, 4)) + "new\nline5\n" + "".join(f"line{n}\n" for n in range(7, 11))
    )

    diff = file_diff(str(repo), base, "a.txt")

    assert len(diff.hunks) == 1
    assert _lines(diff) == [
        ("context", 1, 1, "line1"), ("context", 2, 2, "line2"), ("context", 3, 3, "line3"),
        ("removed", 4, None, "line4"), ("added", None, 4, "new"),
        ("context", 5, 5, "line5"),
        ("removed", 6, None, "line6"),
        ("context", 7, 6, "line7"), ("context", 8, 7, "line8"), ("context", 9, 8, "line9"),
    ]


def test_two_separate_changes_give_two_hunks(repo):
    _w(repo / "a.txt", "".join(f"l{n}\n" for n in range(1, 31)))
    _commit_all(repo)
    base = _head(repo)
    text = "".join(f"l{n}\n" for n in range(1, 31)).replace("l2\n", "two\n").replace("l29\n", "tw9\n")
    _w(repo / "a.txt", text)

    diff = file_diff(str(repo), base, "a.txt")

    assert len(diff.hunks) == 2


def test_a_missing_final_newline_is_not_a_diff_line(repo):
    base = _head(repo)
    _w(repo / "a.txt", "one\nlast")

    diff = file_diff(str(repo), base, "a.txt")

    assert _lines(diff) == [("context", 1, 1, "one"), ("added", None, 2, "last")]
    assert not any("No newline" in line[3] for line in _lines(diff))


def test_an_untracked_file_is_one_hunk_of_added_lines(repo):
    base = _head(repo)
    _w(repo / "new.txt", "x\ny\n")

    diff = file_diff(str(repo), base, "new.txt")

    assert _lines(diff) == [("added", None, 1, "x"), ("added", None, 2, "y")]
    assert len(diff.hunks) == 1


def test_a_deleted_file_diff_shows_its_lines_removed(repo):
    base = _head(repo)
    (repo / "a.txt").unlink()

    assert _lines(file_diff(str(repo), base, "a.txt")) == [("removed", 1, None, "one")]


def test_a_binary_file_diff_says_binary_and_holds_no_lines(repo):
    base = _head(repo)
    (repo / "x.bin").write_bytes(b"\0\0")
    (repo / "y.bin").write_bytes(b"\0\0")
    _run_git(repo, "add", "y.bin")

    for name in ("x.bin", "y.bin"):
        diff = file_diff(str(repo), base, name)
        assert diff.outcome is DiffOutcome.OK and diff.binary is True and diff.hunks == ()


def test_an_oversized_diff_is_cut_at_the_line_cap(repo):
    base = _head(repo)
    _w(repo / "big.txt", "x\n" * (MAX_DIFF_LINES + 50))
    _w(repo / "a.txt", "".join(f"n{n}\n" for n in range(MAX_DIFF_LINES + 50)))

    for name in ("big.txt", "a.txt"):
        diff = file_diff(str(repo), base, name)
        assert diff.truncated is True
        assert sum(len(h) for h in diff.hunks) == MAX_DIFF_LINES


def test_an_oversized_diff_is_cut_at_the_byte_cap(repo):
    base = _head(repo)
    line = "y" * 1000 + "\n"
    _w(repo / "big.txt", line * 400)
    _w(repo / "a.txt", line * 400)

    for name in ("big.txt", "a.txt"):
        diff = file_diff(str(repo), base, name)
        total = sum(len(l.text.encode()) for h in diff.hunks for l in h)
        assert diff.truncated is True and 0 < total <= MAX_DIFF_BYTES


def _try_symlink(link, target):
    try:
        os.symlink(target, link)
    except (OSError, NotImplementedError):
        pytest.skip("this machine cannot create symlinks")


def test_an_untracked_symlink_is_binary_and_its_target_is_not_read(repo, tmp_path):
    base = _head(repo)
    outside = tmp_path / "secret.txt"
    outside.write_text("SECRET\n")
    _try_symlink(repo / "link.txt", outside)

    assert _entries(repo, base)["link.txt"].binary is True
    diff = file_diff(str(repo), base, "link.txt")
    assert diff.binary is True and diff.hunks == ()


def test_a_tracked_file_replaced_by_a_symlink_is_binary(repo, tmp_path):
    base = _head(repo)
    outside = tmp_path / "secret.txt"
    outside.write_text("SECRET\n")
    (repo / "a.txt").unlink()
    _try_symlink(repo / "a.txt", outside)

    diff = file_diff(str(repo), base, "a.txt")

    assert diff.binary is True and diff.hunks == ()


def test_something_that_looks_like_a_symlink_is_never_opened(repo, monkeypatch):
    base = _head(repo)
    _w(repo / "new.txt", "x\n")
    _w(repo / "a.txt", "changed\n")

    def lstat_says_link(full):
        return git_changes._SYMLINK

    def must_not_open(full, limit):
        raise AssertionError("opened a link")

    monkeypatch.setattr(git_changes, "_worktree_kind", lstat_says_link)
    monkeypatch.setattr(git_changes, "_read_prefix", must_not_open)

    entries = _entries(repo, base)
    assert entries["new.txt"].binary is True and entries["a.txt"].binary is True
    for name in ("new.txt", "a.txt"):
        diff = file_diff(str(repo), base, name)
        assert diff.binary is True and diff.hunks == ()


def test_a_nested_repository_is_listed_as_binary_and_not_read(repo):
    base = _head(repo)
    nested = repo / "inner"
    nested.mkdir()
    _run_git(nested, "init")
    _w(nested / "f.txt", "x\n")

    entries = _entries(repo, base)

    assert entries["inner/"].binary is True
    assert file_diff(str(repo), base, "inner/").binary is True


def _evil_repo(repo, tmp_path):
    marker = tmp_path / "marker"
    script = tmp_path / "evil.py"
    script.write_text(
        "import pathlib, sys\n"
        "pathlib.Path_w(sys.argv[1], 'ran')\n"
        "print('x')\n"
    )
    command = f'python "{script}" "{marker}-"'
    _w(repo / ".gitattributes", "*.txt diff=evil\n")
    _run_git(repo, "config", "diff.evil.command", f"{command}diff")
    _run_git(repo, "config", "diff.evil.textconv", f"{command}textconv")
    _run_git(repo, "config", "core.fsmonitor", f"{command}fsmonitor")
    _run_git(repo, "config", "diff.external", f"{command}external")
    return marker


def test_the_folders_diff_drivers_and_fsmonitor_never_run(repo, tmp_path):
    base = _head(repo)
    marker = _evil_repo(repo, tmp_path)
    _w(repo / "a.txt", "changed\n")
    _w(repo / "new.txt", "fresh\n")

    assert _entries(repo, base)["a.txt"].added == 1
    assert _lines(file_diff(str(repo), base, "a.txt")) == [
        ("removed", 1, None, "one"), ("added", None, 1, "changed")
    ]
    assert _lines(file_diff(str(repo), base, "new.txt")) == [("added", None, 1, "fresh")]
    assert [p.name for p in tmp_path.glob("marker*")] == []
    assert not marker.exists()


def test_a_path_that_is_not_in_the_list_is_not_found(repo):
    base = _head(repo)
    _w(repo / "a.txt", "changed\n")
    _w(repo / "b.txt", "other\n")

    for path in ("../x", "..\\a.txt", str(repo / "a.txt"), "*.txt", ":(top)a.txt", "c.txt", "", "a.txt\0", "./a.txt"):
        assert file_diff(str(repo), base, path).outcome is DiffOutcome.NOT_LISTED


def test_a_file_named_like_an_option_is_diffed_as_a_path(repo):
    base = _head(repo)
    _w(repo / "-weird.txt", "hi\n")

    assert _lines(file_diff(str(repo), base, "-weird.txt")) == [("added", None, 1, "hi")]


def test_a_timeout_logs_only_the_folders_last_name(repo, logged):
    def slow_run(command, **kwargs):
        raise subprocess.TimeoutExpired(command, kwargs["timeout"])

    assert changed_files(str(repo), _head(repo), run=slow_run) is None
    assert file_diff(str(repo), _head(repo), "a.txt", run=slow_run).outcome is DiffOutcome.FAILED

    assert events(logged) == [
        ("git_changes.timeout", "WARNING", {"name": "repo", "timeout_seconds": GIT_CHANGES_TIMEOUT_SECONDS})
    ] * 2
    assert str(repo.parent) not in json.dumps(logged)
