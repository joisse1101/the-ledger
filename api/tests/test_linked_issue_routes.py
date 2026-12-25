"""Linking existing issues over HTTP: each answer, the limits, and that only this PC can change anything."""

import pytest

from app import deps
from app.core.linked_issue import ProjectRepo
from app.repositories import linked_issue_store, session_log_store as store
from app.repositories.db import connection
from app.services import linked_issue_service
from test_api_data import TOKEN, _client, _remote_client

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
