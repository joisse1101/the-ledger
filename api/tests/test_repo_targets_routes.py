"""GET /api/repo-targets: the repos Write an issue offers, over HTTP with mock repos."""

from app import deps
from app.core.worktrees import WorktreeFolder
from app.repositories.claude_projects import ClaudeProject
from app.services import project_service, settings_service
from test_api_data import TOKEN, _client, _remote_client


def _project(path) -> ClaudeProject:
    return ClaudeProject(str(path), True, None, "", None, None, None, None, None, [])


def _offer(monkeypatch, *paths):
    monkeypatch.setattr(project_service, "list_projects", lambda: [_project(p) for p in paths])
    monkeypatch.setattr(settings_service, "get_worktree_folders", lambda: [WorktreeFolder("trees", False)])


def test_lists_a_project_and_its_worktree_with_the_picker_fields(tmp_path, monkeypatch):
    repo = tmp_path / "app"
    worktree = repo / "trees" / "fix"
    worktree.mkdir(parents=True)
    (worktree / ".git").write_text("gitdir: elsewhere", encoding="utf-8")
    _offer(monkeypatch, repo)
    resp = _client().get("/api/repo-targets")
    assert resp.status_code == 200
    targets = resp.json()["targets"]
    assert [(t["kind"], t["label"], t["path"], t["project_path"]) for t in targets] == [
        ("project", "app", str(repo), str(repo)),
        ("worktree", "app / fix", str(worktree), str(repo)),
    ]
    assert all(set(t) == {"id", "label", "kind", "path", "project_path"} for t in targets)


def test_a_missing_project_folder_is_not_offered(tmp_path, monkeypatch):
    _offer(monkeypatch, tmp_path / "gone")
    assert _client().get("/api/repo-targets").json() == {"targets": []}


def test_a_remote_request_with_the_token_can_read_it(tmp_path, monkeypatch):
    (tmp_path / "app").mkdir()
    _offer(monkeypatch, tmp_path / "app")
    monkeypatch.setattr(deps, "access_token", TOKEN)
    resp = _remote_client().get("/api/repo-targets")
    assert resp.status_code == 200
    assert len(resp.json()["targets"]) == 1
