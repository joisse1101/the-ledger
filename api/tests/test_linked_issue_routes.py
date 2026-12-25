"""Linking existing issues over HTTP: each answer, the limits, and that only this PC can change anything."""

import json
import subprocess

import pytest
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient

from app import deps, main as app_main
from app.core.linked_issue import ProjectRepo
from app.infra.issue_cli import IssueCli
from app.repositories import linked_issue_store, session_log_store as store
from app.repositories.db import connection
from app.services import issue_service, linked_issue_service
from test_api_data import TOKEN, _client, _remote_client
from test_follow_up_routes import _WRITES
from test_mcp_tools import call

NOW = "2024-01-01T10:00:00+00:00"
LINK = "https://gitlab.example.com/bob/mock-api/-/issues/7"
READ = "/api/issue-links/read"


@pytest.fixture
def follow_up(isolated_db, monkeypatch):
    """A follow-up of the project `alpha`, whose repo is `alice/mock-app`; answers with its id."""
    repo = ProjectRepo("github", "github.com", "alice/mock-app")
    monkeypatch.setattr(linked_issue_service, "repo_of_project", lambda name: repo if name == "alpha" else None)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return store.create_follow_up(
        store.NewFollowUp("fix-later", "Cache", project="alpha"), store.NewEvent("flagged", "you"), NOW
    )["id"]


def _stored():
    with connection.connect_history() as conn:
        return list(conn.iterdump())


def test_the_repo_of_a_project_or_null(follow_up):
    client = _client()

    assert client.get("/api/issue-repo", params={"project": "alpha"}).json() == {
        "repo": {"provider": "github", "label": "alice/mock-app"}
    }
    assert client.get("/api/issue-repo", params={"project": "beta"}).json() == {"repo": None}


def test_reading_answers_the_issues_and_what_is_left_and_saves_nothing(follow_up):
    before = _stored()

    resp = _client().post(READ, json={"text": "#3 nope", "project": "alpha", "linked": [LINK]})

    assert resp.status_code == 200
    assert [i["url"] for i in resp.json()["issues"]] == ["https://github.com/alice/mock-app/issues/3"]
    assert resp.json()["left"] == ["nope"] and "is not an issue link or number." in resp.json()["error"]
    assert _client().post(READ, json={"text": "x", "linked": ["#3"]}).status_code == 422
    assert _stored() == before


def test_add_remove_and_restore(follow_up):
    client = _client()
    url = f"/api/follow-ups/{follow_up}/issues"

    added = client.post(url, json={"text": f"#3, {LINK} nope"}).json()

    assert [i["number"] for i in added["follow_up"]["issues"]] == [3, 7]
    assert added["added"] == [i["id"] for i in added["follow_up"]["issues"]] and added["left"] == ["nope"]
    first = added["added"][0]
    removed = client.delete(f"{url}/{first}")
    assert removed.status_code == 200 and [i["number"] for i in removed.json()["follow_up"]["issues"]] == [7]
    assert client.delete(f"{url}/{first}").status_code == 404
    restored = client.post(f"{url}/{first}/restore")
    assert restored.status_code == 200 and [i["number"] for i in restored.json()["follow_up"]["issues"]] == [3, 7]
    assert client.post(f"{url}/{first}/restore").status_code == 409
    client.delete(f"{url}/{first}")
    client.post(url, json={"text": "#3"})
    assert client.post(f"{url}/{first}/restore").status_code == 409


def test_unknown_ids_are_404_and_an_impossible_one_422(follow_up):
    client = _client()

    assert client.post("/api/follow-ups/999/issues", json={"text": "#1"}).status_code == 404
    assert client.delete(f"/api/follow-ups/{follow_up}/issues/999").status_code == 404
    assert client.delete(f"/api/follow-ups/{follow_up}/issues/{2**64}").status_code == 422


@pytest.mark.parametrize("path", [READ, "/api/follow-ups/{}/issues"])
def test_a_too_long_text_is_refused(follow_up, path):
    before = _stored()

    assert _client().post(path.format(follow_up), json={"text": "1" * 4001}).status_code == 422
    assert _client().post(path.format(follow_up), json={"text": " " * 4000}).status_code == 200
    assert _stored() == before


def test_another_device_reads_the_repo_and_changes_nothing(follow_up):
    issue_id = linked_issue_store.add(
        follow_up, linked_issue_service.refs_of_links([LINK])[0], NOW
    )["id"]
    remote = _remote_client()
    url = f"/api/follow-ups/{follow_up}/issues"
    before = _stored()

    assert remote.get("/api/issue-repo", params={"project": "alpha"}).status_code == 200
    for method, path, body in (
        ("POST", READ, {"text": "#1"}),
        ("POST", url, {"text": "#1"}),
        ("DELETE", f"{url}/{issue_id}", None),
        ("POST", f"{url}/{issue_id}/restore", None),
    ):
        response = remote.request(method, path, **({} if body is None else {"json": body}))
        assert response.status_code == 403, f"{method} {path}"
    assert _stored() == before


class FakeIssueRun:
    """Stands in for `subprocess.run` of `gh`: every issue is open, or with `offline` set no server answers."""

    def __init__(self):
        self.commands = []
        self.offline = False

    def __call__(self, command, **kwargs):
        self.commands.append(command)
        if self.offline:
            raise subprocess.TimeoutExpired(command, 20)
        number = int(command[-1].rsplit("/", 1)[1])
        body = json.dumps({"number": number, "state": "open", "title": "mock title"})
        return subprocess.CompletedProcess(command, 0, stdout=body, stderr="")


@pytest.fixture
def issue_run(monkeypatch):
    run = FakeIssueRun()
    monkeypatch.setattr(linked_issue_service, "issue_cli", IssueCli(run))
    return run


def test_a_check_answers_the_follow_up_and_whether_a_server_was_reached(follow_up, issue_run):
    client = _client()
    url = f"/api/follow-ups/{follow_up}/check-issues"
    assert client.post(url).status_code == 422
    client.post(f"/api/follow-ups/{follow_up}/issues", json={"text": "#3"})

    checked = client.post(url)

    assert checked.status_code == 200 and checked.json()["reached"] is True
    [issue] = checked.json()["follow_up"]["issues"]
    assert (issue["status"], issue["title"], issue["error"]) == ("open", "mock title", "") and issue["checked_at"]
    issue_run.offline = True
    offline = client.post(url).json()
    assert offline["reached"] is False and offline["follow_up"]["issues"] == [issue]
    assert client.post("/api/follow-ups/999/check-issues").status_code == 404
    assert client.post(f"/api/follow-ups/{2**64}/check-issues").status_code == 422


def test_another_device_gets_403_and_nothing_is_asked(follow_up, issue_run):
    _client().post(f"/api/follow-ups/{follow_up}/issues", json={"text": "#3"})
    before = _stored()

    assert _remote_client().post(f"/api/follow-ups/{follow_up}/check-issues").status_code == 403
    assert issue_run.commands == [] and _stored() == before


def test_no_other_follow_up_route_and_no_tool_checks_an_issue(follow_up, issue_run, monkeypatch):
    class NoCli:
        def create_issue(self, *args):
            return None

        def remote_url(self, path):
            return None

    monkeypatch.setattr(issue_service, "cli", NoCli())
    monkeypatch.setattr(linked_issue_service, "cli", NoCli())
    check = ("POST", "/api/follow-ups/{follow_up_id}/check-issues")
    # The writes that make or change a follow-up, without the ones that start Claude.
    writes = {
        route: body for route, body in _WRITES.items()
        if route != check and any(word in route[1] for word in ("follow-up", "issue", "flag"))
    }
    reads = (
        "/api/follow-ups", "/api/follow-ups/{follow_up_id}", "/api/follow-ups/{follow_up_id}/trace",
        "/api/issue-repo", "/api/sessions/{session_id}/checkpoint-flags",
    )
    every_route = {
        (method, context.path)
        for context in iter_route_contexts(app_main.app.routes)
        if any(word in (context.path or "") for word in ("follow-up", "issue", "flag"))
        for method in context.methods - {"HEAD", "OPTIONS"}
    }
    assert every_route == set(writes) | {check} | {("GET", path) for path in reads}

    with TestClient(
        app_main.create_app(), base_url="http://localhost", client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger"},
    ) as client:
        client.post(f"/api/follow-ups/{follow_up}/issues", json={"text": "#3"})
        [issue] = client.get(f"/api/follow-ups/{follow_up}").json()["follow_up"]["issues"]
        ids = {"follow_up_id": follow_up, "session_id": "mock-a", "flag_id": 1, "note_id": 1, "issue_id": issue["id"]}
        for path in reads:
            assert client.get(path.format(**ids)).status_code < 500, path
        for (method, path), body in writes.items():
            response = client.request(method, path.format(**ids), **({} if body is None else {"json": body}))
            assert response.status_code < 500, f"{method} {path}"
        assert client.post("/api/refresh").status_code < 500
        body, error = call(client, "get_follow_up_trace", number=follow_up)

    assert error is None and body["follow_up"]["number"] == follow_up
    assert issue_run.commands == []
