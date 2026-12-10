"""Targets come from the projects list and the disk, using mock repos under pytest's base temp."""

import json
from pathlib import Path

import pytest
from log_events import events, named

from app.domain import new_worktree
from app.domain.new_worktree import NewWorktree
from app.infra.git_worktree import GitWorktreeError
from app.repositories.claude_projects import ClaudeProject
from app.core.worktrees import WorktreeFolder
from app.services import project_service, settings_service, terminal_target_service
from app.services.errors import Conflict, InvalidInput, NotFound, OperationFailed

FOLDERS = [WorktreeFolder(".claude/worktrees", True), WorktreeFolder("trees", False)]


def _project(path) -> ClaudeProject:
    return ClaudeProject(str(path), True, None, "", None, None, None, None, None, [])


@pytest.fixture
def listed(monkeypatch):
    """Set the listed project paths the service sees."""
    paths: list = []
    monkeypatch.setattr(project_service, "list_projects", lambda: [_project(p) for p in paths])
    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: FOLDERS)
    return paths


def _worktree(repo, folder, name, *, git_is_file=True):
    wt = repo / folder / name
    wt.mkdir(parents=True)
    if git_is_file:
        (wt / ".git").write_text("gitdir: elsewhere", encoding="utf-8")
    else:
        (wt / ".git").mkdir()
    return wt


def test_lists_a_project_and_its_worktrees_from_every_recognised_folder(tmp_path, listed):
    repo = tmp_path / "app"
    first = _worktree(repo, "trees", "fix")
    second = _worktree(repo, ".claude/worktrees", "idea")
    listed.append(repo)
    targets = terminal_target_service.list_targets()
    assert {t.path for t in targets} == {str(repo), str(first), str(second)}


def test_a_folder_without_a_git_file_is_not_a_worktree(tmp_path, listed):
    repo = tmp_path / "app"
    _worktree(repo, "trees", "clone", git_is_file=False)
    listed.append(repo)
    assert [t.kind for t in terminal_target_service.list_targets()] == ["project"]


def test_a_missing_project_folder_is_skipped(tmp_path, listed):
    listed.append(tmp_path / "gone")
    assert terminal_target_service.list_targets() == []


def test_unknown_id_resolves_to_nothing(tmp_path, listed):
    (tmp_path / "app").mkdir()
    listed.append(tmp_path / "app")
    assert terminal_target_service.resolve_target("0123456789abcdef") is None


def test_a_listed_id_resolves_and_a_worktrees_guard_root_is_its_project(tmp_path, listed):
    repo = tmp_path / "app"
    worktree = _worktree(repo, "trees", "fix")
    listed.append(repo)
    by_path = {t.path: t for t in terminal_target_service.list_targets()}
    target = terminal_target_service.resolve_target(by_path[str(worktree)].id)
    assert target is not None
    assert target.guard_root == str(repo)


def test_a_worktree_path_project_is_folded_under_its_parent(tmp_path, listed):
    repo = tmp_path / "app"
    worktree = _worktree(repo, "trees", "fix")
    listed.extend([repo, worktree])
    targets = terminal_target_service.list_targets()
    assert [t.kind for t in targets] == ["project", "worktree"]


def test_a_removed_project_is_no_longer_resolved(tmp_path, listed):
    repo = tmp_path / "app"
    repo.mkdir()
    listed.append(repo)
    target_id = terminal_target_service.list_targets()[0].id
    listed.clear()
    assert terminal_target_service.resolve_target(target_id) is None


# --- creating a worktree ---------------------------------------------------------------------------------------


class FakeGit:
    """Stands in for `GitWorktrees`: records the calls and, like git, makes the folder on `add`."""

    def __init__(self):
        self.added: list[tuple[str, str, str]] = []
        self.branches: set[str] = set()
        self.add_error = None

    def branch_exists(self, root, branch):
        return branch in self.branches

    def add(self, root, path, branch):
        if self.add_error:
            raise GitWorktreeError(self.add_error)
        self.added.append((root, path, branch))
        Path(path).mkdir(parents=True)


@pytest.fixture
def git(monkeypatch, listed):
    # The mock repos live under pytest's base temp, which sits inside this repo's own `.trees` folder, so
    # the real `.trees` would fold them into a parent repo. Use the `trees` folder of FOLDERS instead.
    monkeypatch.setattr(new_worktree, "WORKTREE_FOLDER", "trees")
    fake = FakeGit()
    monkeypatch.setattr(terminal_target_service, "git_worktrees", fake)
    return fake


def _project_id(repo, listed):
    listed.append(repo)
    return terminal_target_service.list_targets()[0].id


def test_creating_a_worktree_adds_it_under_the_worktree_folder_on_a_typed_branch(tmp_path, listed, git):
    repo = tmp_path / "app"
    repo.mkdir()

    target = terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("stop-print", "fix"))

    assert git.added == [(str(repo), str(repo / "trees" / "stop-print"), "fix/stop-print")]
    assert (target.kind, target.path, target.guard_root) == ("worktree", str(repo / "trees" / "stop-print"), str(repo))


def test_creating_a_worktree_logs_the_branch_and_the_repository_folders_last_name_only(tmp_path, listed, git, logged):
    repo = tmp_path / "app"
    repo.mkdir()

    terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("stop-print", "fix"))

    assert events(logged) == [("terminal.create_worktree", "INFO", {"name": "app", "branch": "fix/stop-print"})]
    assert str(tmp_path) not in json.dumps(logged)


def test_a_refused_or_failed_worktree_logs_no_create_event(tmp_path, listed, git, logged):
    repo = tmp_path / "app"
    (repo / "trees" / "taken").mkdir(parents=True)
    project_id = _project_id(repo, listed)
    git.branches.add("fix/old")
    git.add_error = "fatal: invalid reference: HEAD"

    with pytest.raises(Conflict):
        terminal_target_service.create_worktree(project_id, NewWorktree("taken", "fix"))
    with pytest.raises(Conflict):
        terminal_target_service.create_worktree(project_id, NewWorktree("old", "fix"))
    with pytest.raises(OperationFailed):
        terminal_target_service.create_worktree(project_id, NewWorktree("x", "fix"))
    with pytest.raises(InvalidInput):
        terminal_target_service.create_worktree(project_id, NewWorktree("a b", "fix"))

    assert named(logged, "terminal.create_worktree") == []


@pytest.mark.parametrize("name", ["", "a b", "a/b", "a\b", "..", "a.b", "x" * 61])
def test_an_invalid_name_is_refused_and_git_is_not_run(tmp_path, listed, git, name):
    repo = tmp_path / "app"
    repo.mkdir()

    with pytest.raises(InvalidInput, match="name"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree(name, "fix"))

    assert git.added == []


@pytest.mark.parametrize("kind", ["", "-x", "a/b", "a b", "a.b", "x" * 21])
def test_an_invalid_type_is_refused_and_git_is_not_run(tmp_path, listed, git, kind):
    repo = tmp_path / "app"
    repo.mkdir()

    with pytest.raises(InvalidInput, match="type"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("ok", kind))

    assert git.added == []


def test_an_existing_folder_is_refused_naming_the_folder(tmp_path, listed, git):
    repo = tmp_path / "app"
    (repo / "trees" / "taken").mkdir(parents=True)

    with pytest.raises(Conflict, match="folder"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("taken", "fix"))

    assert git.added == []


def test_an_existing_branch_is_refused_naming_the_branch(tmp_path, listed, git):
    repo = tmp_path / "app"
    repo.mkdir()
    git.branches.add("fix/old")

    with pytest.raises(Conflict, match="branch fix/old"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("old", "fix"))

    assert git.added == []


def test_a_worktree_folder_that_is_not_recognised_is_refused(tmp_path, monkeypatch, listed, git):
    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: [WorktreeFolder(".claude/worktrees", True)])
    repo = tmp_path / "app"
    repo.mkdir()

    with pytest.raises(InvalidInput, match="trees"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("x", "fix"))

    assert git.added == []


def test_an_unknown_project_is_not_found(tmp_path, listed, git):
    with pytest.raises(NotFound):
        terminal_target_service.create_worktree("0123456789abcdef", NewWorktree("x", "fix"))


def test_a_project_that_is_itself_a_worktree_creates_under_the_repository_root(tmp_path, listed, git):
    repo = tmp_path / "app"
    existing = _worktree(repo, "trees", "first")
    listed.append(existing)
    project = terminal_target_service.list_targets()[0]

    target = terminal_target_service.create_worktree(project.id, NewWorktree("second", "feat"))

    assert git.added == [(str(repo), str(repo / "trees" / "second"), "feat/second")]
    assert target.guard_root == str(repo)


def test_a_git_failure_is_reported_with_gits_message(tmp_path, listed, git):
    repo = tmp_path / "app"
    repo.mkdir()
    git.add_error = "fatal: invalid reference: HEAD"

    with pytest.raises(OperationFailed, match="invalid reference"):
        terminal_target_service.create_worktree(_project_id(repo, listed), NewWorktree("x", "fix"))
