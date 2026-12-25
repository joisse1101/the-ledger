"""The repo a number means, and linking, removing and putting back issues. `git` is faked."""

import subprocess

import pytest

from app.core.linked_issue import IssueRef, ProjectRepo
from app.domain import follow_up_trace
from app.domain.repo_targets import RepoTarget
from app.infra.repo_cli import RepoCli
from app.repositories import linked_issue_store, session_log_store as store
from app.repositories.db import connection
from app.services import linked_issue_service as service, repo_target_service
from app.services.errors import Conflict, InvalidInput, NotFound
from log_events import events

GITHUB = "https://github.com/alice/mock-app.git"
NOW = "2024-01-01T10:00:00+00:00"
LINK = "https://gitlab.example.com/bob/mock-api/-/issues/7"


class FakeGit:
    """Stands in for `subprocess.run`: answers `git remote get-url origin` from `origins`, by folder."""

    def __init__(self):
        self.origins = {}
        self.commands = []

    def __call__(self, command, **kwargs):
        self.commands.append(command)
        origin = self.origins.get(command[2])
        return subprocess.CompletedProcess(command, 0 if origin else 2, stdout=f"{origin or ''}\n", stderr="")


@pytest.fixture
def git(monkeypatch):
    fake = FakeGit()
    monkeypatch.setattr(service, "cli", RepoCli(fake))
    targets = []
    monkeypatch.setattr(repo_target_service, "list_targets", lambda: targets)

    def project(origin, label="alpha", kind="project"):
        folder = f"/h/{len(targets)}/{label}"
        targets.append(RepoTarget(str(len(targets)), folder, label, kind, folder))
        fake.origins[folder] = origin

    fake.project = project
    return fake


@pytest.mark.parametrize(
    "origin, expected",
    [
        (GITHUB, ProjectRepo("github", "github.com", "alice/mock-app")),
        ("git@github.com:alice/mock-app.git", ProjectRepo("github", "github.com", "alice/mock-app")),
        ("git@gitlab.com:bob/mock-api.git", ProjectRepo("gitlab", "gitlab.com", "bob/mock-api")),
        (
            "ssh://git@gitlab.example.com:2222/bob/tools/mock-api",
            ProjectRepo("gitlab", "gitlab.example.com", "bob/tools/mock-api"),
        ),
        ("https://code.example.com/bob/mock-api", None),
        ("https://[bad/bob/mock-api", None),
        ("../mock-api", None),
        (None, None),
    ],
    ids=["github", "github ssh", "gitlab", "self-hosted gitlab", "another server", "bad host", "local", "no origin"],
)
def test_reads_the_repo_of_a_project_from_its_origin(git, origin, expected):
    git.project(origin)

    assert service.repo_of_project("alpha") == expected
    assert [command[:1] + command[3:] for command in git.commands] == [["git", "remote", "get-url", "origin"]]


@pytest.mark.parametrize("name", ["beta", ""], ids=["unknown", "none"])
def test_no_such_project_has_no_repo_and_runs_nothing(git, name):
    git.project(GITHUB)
    git.project(GITHUB, label="beta", kind="worktree")

    assert service.repo_of_project(name) is None
    assert git.commands == []


def test_two_projects_of_one_name_share_one_repo(git):
    git.project(GITHUB)
    git.project("git@github.com:Alice/Mock-App.git")

    assert service.repo_of_project("alpha") == ProjectRepo("github", "github.com", "alice/mock-app")


@pytest.mark.parametrize("other", ["https://github.com/bob/mock-api", "https://code.example.com/bob/mock-api"])
def test_two_projects_of_one_name_with_two_repos_have_none(git, other):
    git.project(GITHUB)
    git.project(other)

    assert service.repo_of_project("alpha") is None
    assert all(command[0] == "git" for command in git.commands)


def _follow_up(kind="fix-later", done=False):
    saved = store.create_follow_up(
        store.NewFollowUp(kind, "Cache", project="alpha"), store.NewEvent("flagged", "you"), NOW
    )
    if done:
        store.add_event(saved["id"], store.new_action_id(), store.NewEvent("done", "you"), NOW,
                        lambda row, rows: follow_up_trace.status_after(row["kind"], rows))
    return saved["id"]


def _history():
    """Everything of a follow-up that linking must leave alone."""
    with connection.connect_history() as conn:
        return [
            [tuple(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY id")]
            for table in ("follow_ups", "follow_up_events")
        ]


def _numbers(answer):
    return [issue["number"] for issue in answer["follow_up"]["issues"]]


@pytest.mark.parametrize("done", [False, True], ids=["waiting", "done"])
@pytest.mark.parametrize("kind", ["fix-later", "bookmark", "handover"])
def test_adds_to_every_kind_and_status_without_a_new_event(isolated_db, git, kind, done):
    git.project(GITHUB)
    follow_up_id = _follow_up(kind, done)
    before = _history()

    answer = service.add(follow_up_id, "#12, mock-api/45\n" + LINK)

    assert _numbers(answer) == [12, 7] and answer["added"] == [i["id"] for i in answer["follow_up"]["issues"]]
    assert [i["status"] for i in answer["follow_up"]["issues"]] == ["not-checked", "not-checked"]
    assert answer["left"] == ["mock-api/45"] and "is not an issue link or number." in answer["error"]
    service.remove(follow_up_id, answer["added"][0])
    service.restore(follow_up_id, answer["added"][0])
    assert _history() == before
    assert all(command[0] == "git" for command in git.commands)


def test_adding_again_is_refused_and_logs_hold_counts_only(isolated_db, git, logged):
    git.project(GITHUB)
    follow_up_id = _follow_up()
    service.add(follow_up_id, LINK)

    answer = service.add(follow_up_id, LINK)

    assert (answer["added"], answer["left"]) == ([], [LINK])
    assert answer["error"] == "GitLab gitlab.example.com/bob/mock-api #7 is already added."
    linked = [attributes for name, _, attributes in events(logged) if name == "follow_up.issues_linked"]
    assert linked[-1] == {"follow_up": follow_up_id, "added": 0, "refused": 1}
    assert "mock-api" not in str(logged)


def test_an_issue_linked_by_another_request_is_already_added(isolated_db, git, monkeypatch):
    follow_up_id = _follow_up()
    linked_issue_store.add(follow_up_id, IssueRef("gitlab", "gitlab.example.com", "bob/mock-api", 7), NOW)
    monkeypatch.setattr(service, "_linked", lambda follow_up_id: [])  # read before the other request saved

    answer = service.add(follow_up_id, LINK)

    assert (answer["added"], answer["left"], _numbers(answer)) == ([], [LINK], [7])
    assert answer["error"] == "GitLab gitlab.example.com/bob/mock-api #7 is already added."


def test_undo_puts_the_issue_back_first_and_only_once(isolated_db, git):
    git.project(GITHUB)
    follow_up_id = _follow_up()
    first, _ = service.add(follow_up_id, "#1 #2")["added"]

    assert _numbers(service.remove(follow_up_id, first)) == [2]
    assert _numbers(service.restore(follow_up_id, first)) == [1, 2]
    with pytest.raises(Conflict, match="not removed"):
        service.restore(follow_up_id, first)


def test_undo_is_a_conflict_when_the_issue_was_linked_again(isolated_db, git):
    git.project(GITHUB)
    follow_up_id = _follow_up()
    [first] = service.add(follow_up_id, "#1")["added"]
    service.remove(follow_up_id, first)
    service.add(follow_up_id, "#1")

    with pytest.raises(Conflict, match="linked again"):
        service.restore(follow_up_id, first)

    assert len(linked_issue_store.list_by_follow_ups([follow_up_id])[follow_up_id]) == 1


def test_unknown_ids_and_another_follow_ups_issue_are_not_found(isolated_db, git):
    git.project(GITHUB)
    owner, other = _follow_up(), _follow_up()
    [issue_id] = service.add(owner, "#1")["added"]

    for action in (service.remove, service.restore):
        for follow_up_id, wanted in ((999, issue_id), (owner, 999), (other, issue_id)):
            with pytest.raises(NotFound):
                action(follow_up_id, wanted)
    with pytest.raises(NotFound):
        service.add(999, "#1")
    service.remove(owner, issue_id)
    with pytest.raises(NotFound):
        service.remove(owner, issue_id)


def test_reads_text_without_a_follow_up_and_saves_nothing(isolated_db, git):
    git.project(GITHUB)
    before = _history()

    answer = service.read("#3 " + LINK, "alpha", [LINK])

    assert answer["issues"] == [{
        "provider": "github", "host": "github.com", "repo": "alice/mock-app", "number": 3,
        "url": "https://github.com/alice/mock-app/issues/3", "label": "alice/mock-app #3",
    }]
    assert answer["left"] == [LINK] and answer["error"].endswith("is already added.")
    assert _history() == before
    assert service.project_repo("alpha") == {"provider": "github", "label": "alice/mock-app"}
    assert service.project_repo("beta") is None


@pytest.mark.parametrize("link", ["#3", "", "mock", f"{LINK} {LINK}8"])
def test_a_linked_entry_that_is_not_one_link_is_refused(git, link):
    with pytest.raises(InvalidInput):
        service.read("x", "alpha", [link])
