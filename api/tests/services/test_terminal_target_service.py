"""Targets come from the projects list and the disk, using mock repos under pytest's base temp."""

import pytest

from app.repositories.claude_projects import ClaudeProject
from app.core.worktrees import WorktreeFolder
from app.services import project_service, settings_service, terminal_target_service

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
