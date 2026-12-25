"""IssueCli with a fake `run`: the commands it issues, what `glab` is started with and how each failure is named.
No test here runs `gh` or `glab`."""

import json
import subprocess

import pytest

from app.core.linked_issue import IssueRef
from app.infra import issue_cli
from app.infra.issue_cli import IssueCli, IssueFailure, IssueRead
from log_events import events

GITHUB = IssueRef("github", "github.com", "alice/mock-app", 3)
GITLAB = IssueRef("gitlab", "gitlab.example.com", "bob/tools/mock-api", 7)

GLAB_VARIABLES = (
    "GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN", "CI_JOB_TOKEN", "GITLAB_HOST", "GITLAB_URI", "GL_HOST",
    "GITLAB_API_HOST", "GITLAB_REPO", "GITLAB_SUBFOLDER",
)


class FakeRun:
    """Answers by the command's first two words ("gh api", "glab auth", "glab api") and records the calls."""

    def __init__(self, **answers):
        self.answers = {key.replace("_", " "): value for key, value in answers.items()}
        self.calls: list[tuple[list[str], dict]] = []

    def __call__(self, command, **kwargs):
        self.calls.append((command, kwargs))
        answer = self.answers[" ".join(command[:2])]
        if isinstance(answer, BaseException):
            raise answer
        returncode, stdout, stderr = answer
        return subprocess.CompletedProcess(command, returncode, stdout=stdout, stderr=stderr)

    @property
    def commands(self):
        return [command for command, _ in self.calls]


def _ok(**issue):
    return 0, json.dumps(issue), ""


def _fails(stderr, code=1):
    return code, "", stderr


SIGNED_IN = (0, "", "Logged in")
GH_OPEN = _ok(number=3, state="open", state_reason=None, title="mock title")
GLAB_OPEN = _ok(iid=7, state="opened", title="mock title")


def _read(run, ref):
    return IssueCli(run).session().read(ref)


def test_asks_github_with_an_argument_list_and_the_fixed_server():
    run = FakeRun(gh_api=GH_OPEN)

    assert _read(run, GITHUB) == IssueRead("open", "mock title")
    assert run.commands == [["gh", "api", "--hostname", "github.com", "repos/alice/mock-app/issues/3"]]
    kwargs = run.calls[0][1]
    assert kwargs["cwd"] == issue_cli.NEUTRAL_FOLDER and kwargs["cwd"].is_dir()
    assert not (kwargs["cwd"] / ".git").exists() and kwargs["cwd"].parent == kwargs["cwd"]
    assert (kwargs["timeout"], kwargs["encoding"], kwargs["errors"]) == (20, "utf-8", "replace")
    assert "shell" not in kwargs


def test_asks_gitlab_for_the_sign_in_first_and_then_the_encoded_path():
    run = FakeRun(glab_auth=SIGNED_IN, glab_api=GLAB_OPEN)

    assert _read(run, GITLAB) == IssueRead("open", "mock title")
    assert run.commands == [
        ["glab", "auth", "status", "--hostname", "gitlab.example.com"],
        ["glab", "api", "--hostname", "gitlab.example.com", "projects/bob%2Ftools%2Fmock-api/issues/7"],
    ]


def test_asks_each_gitlab_server_for_its_sign_in_once_per_check():
    run = FakeRun(glab_auth=SIGNED_IN, glab_api=GLAB_OPEN)
    cli = IssueCli(run)
    check = cli.session()

    check.read(GITLAB)
    check.read(IssueRef("gitlab", "gitlab.example.com", "bob/mock-api", 7))
    check.read(IssueRef("gitlab", "other.example.com", "bob/mock-api", 7))
    cli.session().read(GITLAB)

    assert [c[4] for c in run.commands if c[1] == "auth"] == [
        "gitlab.example.com", "other.example.com", "gitlab.example.com",
    ]


def test_glab_gets_no_variable_that_carries_a_token_or_points_elsewhere(monkeypatch):
    for name in (*GLAB_VARIABLES, "GH_TOKEN", "GH_HOST", "GH_REPO", "MOCK_KEPT"):
        monkeypatch.setenv(name, "mock-value")
    run = FakeRun(glab_auth=SIGNED_IN, glab_api=GLAB_OPEN, gh_api=GH_OPEN)
    check = IssueCli(run).session()

    check.read(GITLAB)
    check.read(GITHUB)

    quiet = {
        "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1", "NO_PROMPT": "1", "GLAB_CHECK_UPDATE": "false",
        "GLAB_SEND_TELEMETRY": "false", "NO_COLOR": "1",
    }
    auth, api, gh = (kwargs["env"] for _, kwargs in run.calls)
    for env in (auth, api):
        assert not set(env) & set(GLAB_VARIABLES) and env["MOCK_KEPT"] == "mock-value"
        assert quiet.items() <= env.items()
    assert gh["GH_TOKEN"] == "mock-value" and gh["GITLAB_TOKEN"] == "mock-value"
    assert "GH_HOST" not in gh and "GH_REPO" not in gh and quiet.items() <= gh.items()


@pytest.mark.parametrize(
    "answer, kind",
    [
        (FileNotFoundError("gh"), "no-cli"),
        (PermissionError("gh"), "failed"),
        (subprocess.TimeoutExpired("gh", 20), "unreachable"),
        (_fails("To get started with GitHub CLI, please run: gh auth login", code=4), "no-cli"),
        (_fails("gh: Bad credentials (HTTP 401)"), "no-cli"),
        (_fails("gh: Forbidden (HTTP 403)"), "not-found"),
        (_fails("gh: Not Found (HTTP 404)"), "not-found"),
        (_fails("gh: HTTP 410"), "not-found"),
        (_fails("gh: dial tcp is down (HTTP 500)"), "failed"),
        (_fails("error connecting to api.github.com"), "unreachable"),
        (_fails("something odd"), "failed"),
        ((0, "<html>", ""), "failed"),
        ((0, "[]", ""), "failed"),
        ((0, "[" * 100_000, ""), "failed"),
        (_ok(number=3, state="merged", title="t"), "failed"),
        (_ok(number=3, state="open", title=None), "failed"),
        (_ok(state="open", title="t"), "failed"),
        (_ok(number=4, state="open", title="t"), "not-found"),
        (_ok(number=3, state="open", title="t", pull_request={}), "not-found"),
    ],
)
def test_names_each_github_failure(answer, kind):
    assert _read(FakeRun(gh_api=answer), GITHUB) == IssueFailure(kind)


@pytest.mark.parametrize(
    "answer, kind",
    [
        (FileNotFoundError("glab"), "no-cli"),
        (PermissionError("glab"), "failed"),
        (subprocess.TimeoutExpired("glab", 20), "unreachable"),
        (_fails("glab: 401 Unauthorized (HTTP 401)"), "no-cli"),
        (_fails("glab: HTTP 403"), "not-found"),
        (_fails("glab: 404 Project Not Found (HTTP 404)"), "not-found"),
        (_fails("glab: HTTP 410"), "not-found"),
        (_fails("glab: HTTP 502"), "failed"),
        (_fails('Get "https://gitlab.example.com": dial tcp: lookup gitlab.example.com: no such host'), "unreachable"),
        (_fails("connectex: the target machine actively refused it"), "unreachable"),
        (_fails("net/http: TLS handshake timeout"), "unreachable"),
        (_fails("context deadline exceeded"), "unreachable"),
        ((0, "nonsense", ""), "failed"),
        (_ok(iid=7, state="open", title="t"), "failed"),
        (_ok(iid=8, state="opened", title="t"), "not-found"),
    ],
)
def test_names_each_gitlab_failure(answer, kind):
    assert _read(FakeRun(glab_auth=SIGNED_IN, glab_api=answer), GITLAB) == IssueFailure(kind)


@pytest.mark.parametrize(
    "answer, kind",
    [
        (FileNotFoundError("glab"), "no-cli"),
        (PermissionError("glab"), "failed"),
        (subprocess.TimeoutExpired("glab", 20), "unreachable"),
        (_fails("gitlab.example.com has not been authenticated with glab. Run `glab auth login`"), "no-cli"),
        (_fails("No GitLab instances have been authenticated with glab"), "no-cli"),
        (_fails("x gitlab.example.com: API call failed: HTTP 401"), "no-cli"),
        (_fails("API call failed: GET https://gitlab.example.com/api/v4/user: 401 Unauthorized"), "no-cli"),
        (_fails("API call failed: dial tcp 192.0.2.1:443: i/o timeout"), "unreachable"),
        (_fails("API call failed: connection refused"), "unreachable"),
        (_fails("API call failed: HTTP 404"), "failed"),
    ],
)
def test_without_a_proven_sign_in_the_server_gets_no_issue_request(answer, kind):
    run = FakeRun(glab_auth=answer)
    check = IssueCli(run).session()

    assert [check.read(GITLAB), check.read(GITLAB)] == [IssueFailure(kind)] * 2
    assert run.commands == [["glab", "auth", "status", "--hostname", "gitlab.example.com"]]


@pytest.mark.parametrize(
    "ref, issue, state",
    [
        (GITHUB, {"number": 3, "state": "closed", "state_reason": "completed"}, "closed"),
        (GITHUB, {"number": 3, "state": "closed", "state_reason": "not_planned"}, "not-planned"),
        (GITHUB, {"number": 3, "state": "closed", "state_reason": "duplicate"}, "closed"),
        (GITHUB, {"number": 3, "state": "closed", "state_reason": None}, "closed"),
        (GITLAB, {"iid": 7, "state": "closed"}, "closed"),
    ],
)
def test_reads_how_an_issue_was_closed(ref, issue, state):
    answer = _ok(title="t", **issue)

    assert _read(FakeRun(gh_api=answer, glab_auth=SIGNED_IN, glab_api=answer), ref) == IssueRead(state, "t")


@pytest.mark.parametrize(
    "title, kept",
    [
        ("  a\r\n\tb\u2028c  ", "a b c"),
        ("a\x00\x1b[31m\x7fb \u202eevil\u2066 \ud800", "a[31mb evil"),
        ("é 日本 \U0001F600", "é 日本 \U0001F600"),
        ("x" * 400, "x" * 300),
    ],
)
def test_cleans_the_title(title, kept):
    run = FakeRun(gh_api=_ok(number=3, state="open", title=title))

    assert _read(run, GITHUB) == IssueRead("open", kept)


def test_runs_nothing_for_another_github_server():
    run = FakeRun()

    assert _read(run, IssueRef("github", "code.example.com", "alice/mock-app", 3)) == IssueFailure("no-cli")
    assert run.calls == []


def test_log_records_hold_the_tool_and_the_kind_only(logged):
    secret = "gitlab.example.com/bob/tools/mock-api mock title https://gitlab.example.com"
    check = IssueCli(FakeRun(glab_auth=SIGNED_IN, glab_api=_fails(secret), gh_api=(0, secret, secret))).session()

    check.read(GITLAB)
    check.read(GITHUB)

    assert events(logged) == [
        ("issue_cli.failed", "WARNING", {"tool": "glab", "kind": "failed"}),
        ("issue_cli.failed", "WARNING", {"tool": "gh", "kind": "failed"}),
    ]
    assert not any(word in json.dumps(logged) for word in ("mock-api", "mock title", "example.com", "alice"))
