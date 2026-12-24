"""The progress report: the renderer, the route, the outcome lookup and the MCP tool, with `gh` faked."""

import json
import subprocess
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main as app_main
from app.domain import progress_report as rules
from app.infra.repo_cli import RepoCli
from app.repositories.db import snapshot
from app.services import outcome_service
from test_api_data import _add_session, _client, _use_live
from test_mcp_endpoint import HEADERS
from test_session_log_routes import _live, _stamp

UTC = timezone.utc


class FakeGh:
    """Answers `gh pr list --head <branch>` from a table and records the calls; never touches GitHub."""

    def __init__(self, table):
        self.table = table
        self.branches = []

    def __call__(self, command, **kwargs):
        branch = command[command.index("--head") + 1]
        self.branches.append(branch)
        answer = self.table.get(branch)
        if answer is None:
            return subprocess.CompletedProcess(command, 0, stdout="[]", stderr="")
        return subprocess.CompletedProcess(
            command, 0, stdout=json.dumps([{"number": answer[0], "state": answer[1], "url": "https://example.com/pr"}]),
            stderr="",
        )


@pytest.fixture
def gh(monkeypatch):
    fake = FakeGh({"feat/alpha-done": (12, "MERGED"), "feat/beta-open": (13, "OPEN")})
    monkeypatch.setattr(outcome_service, "lookup", outcome_service.OutcomeLookup(RepoCli(run=fake)))
    return fake


@pytest.fixture
def report(isolated_db, write_config, write_transcript, monkeypatch, gh):
    write_config(isolated_db / "claude.json", {})
    _add_session(isolated_db, write_transcript, "mock-a", "/h/alpha", branch="feat/alpha-live", text="build\nthe  thing", ts=_stamp(hours=1))
    _add_session(isolated_db, write_transcript, "mock-b", "/h/alpha", branch="feat/alpha-done", text="second task", ts=_stamp(days=3))
    _add_session(isolated_db, write_transcript, "mock-c", "/h/beta", branch="feat/beta-open", text="third", ts=_stamp(hours=2))
    _add_session(isolated_db, write_transcript, "mock-d", "/h/beta", branch="main", text="on main", ts=_stamp(days=2))
    snapshot.refresh()
    _use_live(monkeypatch, [_live("mock-a", "/h/alpha", "busy"), _live("mock-c", "/h/beta", "idle")])
    return _client()


def _titles(section, key):
    return [item["title"] for item in section[key]]


def test_report_lists_completed_per_project_and_only_ongoing_when_asked(report):
    body = report.get("/api/progress-report").json()

    assert [p["name"] for p in body["projects"]] == ["alpha", "beta"]
    assert body["completed_count"] == 2 and body["ongoing_count"] == 0
    assert all(p["ongoing"] == [] for p in body["projects"])

    with_going = report.get("/api/progress-report?include_ongoing=true").json()
    assert with_going["ongoing_count"] == 2
    assert "### Still going" in with_going["markdown"]
    assert "### Still going" not in body["markdown"]


def test_report_gives_each_completed_task_its_pull_request_and_skips_main(report, gh):
    body = report.get("/api/progress-report").json()
    alpha, beta = body["projects"]

    assert alpha["completed"][0]["outcome_text"] == "PR #12 merged"
    assert alpha["completed"][0]["outcome"]["url"] == "https://example.com/pr"
    assert beta["completed"][0]["outcome"] is None
    assert "(PR #12 merged)" in body["markdown"]
    assert "main" not in gh.branches
    assert "feat/alpha-live" not in gh.branches  # an ongoing session has no outcome to look up


def test_markdown_is_one_text_with_heading_counts_why_and_one_line_per_field(report):
    body = report.get("/api/progress-report?include_ongoing=true").json()
    markdown = body["markdown"]

    assert markdown.startswith(f"# Progress report: {body['range_label']}\n")
    assert "## alpha\n\n1 finished, 1 still going\n" in markdown
    assert "  - Why: second task\n" in markdown
    assert "  - Why: build the thing" not in markdown  # the ongoing session is not a completed task
    assert "- build\nthe" not in markdown
    assert markdown.endswith("\n") and not markdown.endswith("\n\n")


def test_report_follows_range_months_projects_and_filters(report):
    day = report.get("/api/progress-report?range=day&include_ongoing=true").json()
    assert [p["name"] for p in day["projects"]] == ["alpha", "beta"]
    assert day["completed_count"] == 0 and "_No finished sessions in this range._" in day["markdown"]

    only_beta = report.get("/api/progress-report?project=beta").json()
    assert [p["name"] for p in only_beta["projects"]] == ["beta"]

    months = report.get("/api/progress-report?months=2020-02").json()
    assert months["projects"] == [] and "_No sessions in this range._" in months["markdown"]
    assert months["range_label"] == "Feb 2020"

    ongoing_only = report.get("/api/progress-report?status=ongoing&include_ongoing=true").json()
    assert ongoing_only["completed_count"] == 0 and ongoing_only["ongoing_count"] == 2


def test_report_by_time_is_one_flat_section(report):
    body = report.get("/api/progress-report?group_by=time").json()

    assert [p["name"] for p in body["projects"]] == ["All projects"]
    assert "[alpha] second task (PR #12 merged)" in body["markdown"]


def test_report_status_ended_and_its_old_name_completed_match(report):
    ended = report.get("/api/progress-report?status=ended&include_ongoing=true").json()
    completed = report.get("/api/progress-report?status=completed&include_ongoing=true").json()
    assert ended["markdown"] == completed["markdown"]
    assert ended["completed_count"] == 2 and ended["ongoing_count"] == 0


def test_report_counts_each_status_option_ignoring_the_status_filter(report):
    expected = {"all": 4, "ongoing": 2, "ended": 2, "handed-over": 0}
    assert report.get("/api/progress-report?status=ended").json()["status_counts"] == expected
    assert report.get("/api/progress-report").json()["status_counts"] == expected
    alpha = report.get("/api/progress-report?project=alpha&status=ongoing").json()["status_counts"]
    assert alpha == {"all": 2, "ongoing": 1, "ended": 1, "handed-over": 0}


@pytest.mark.parametrize("query", ["range=year", "status=nope", "status=unknown", "group_by=week", "months=2020-13"])
def test_report_rejects_bad_values(report, query):
    assert report.get(f"/api/progress-report?{query}").status_code == 422


def test_session_outcome_route(report):
    assert report.get("/api/sessions/mock-b/outcome").json()["outcome"] == {
        "kind": "pull-request", "number": 12, "state": "merged", "url": "https://example.com/pr",
    }
    assert report.get("/api/sessions/mock-d/outcome").json() == {"outcome": None}
    assert report.get("/api/sessions/mock-unknown/outcome").status_code == 404


def test_a_branch_is_looked_up_once_within_the_cache_time(report, gh):
    report.get("/api/progress-report")
    report.get("/api/progress-report")
    report.get("/api/sessions/mock-b/outcome")

    assert gh.branches.count("feat/alpha-done") == 1


# ------------------------------------------------ the lookup itself


def test_lookup_caps_the_branches_asked_and_skips_uninformative_ones(monkeypatch):
    fake = FakeGh({})
    lookup = outcome_service.OutcomeLookup(RepoCli(run=fake))
    keys = [("/w", f"b{i}") for i in range(outcome_service.MAX_LOOKUPS_PER_REPORT + 5)] + [("/w", "main")]

    answers = lookup.lookup_all(keys)

    assert len(fake.branches) == outcome_service.MAX_LOOKUPS_PER_REPORT
    assert set(answers) == set(keys) and all(answer is None for answer in answers.values())


def test_a_miss_is_asked_again_sooner_than_a_hit():
    now = [0.0]
    fake = FakeGh({"hit": (1, "OPEN")})
    lookup = outcome_service.OutcomeLookup(RepoCli(run=fake), clock=lambda: now[0], ttl=300, miss_ttl=60)

    lookup.lookup_all([("/w", "hit"), ("/w", "miss")])
    now[0] = 61
    lookup.lookup_all([("/w", "hit"), ("/w", "miss")])

    assert fake.branches.count("hit") == 1 and fake.branches.count("miss") == 2


# ------------------------------------------------ the pure renderer


def _card(**changes):
    card = {
        "session_id": "mock-1", "title": "Fix login", "project": "alice-app", "git_branch": "feat/login",
        "updated_at": "2026-12-14T16:40:00+00:00", "why": "login   fails\nsometimes", "status": "ended",
        "status_label": "Ended", "quiet_minutes": None, "latest_checkpoint": None,
    }
    return {**card, **changes}


def test_range_label_for_a_range_and_for_months():
    now = datetime(2026, 12, 15, 8, 10, tzinfo=UTC)

    assert rules.range_label("week", [], now, UTC) == "Past week, 8 Dec to 15 Dec 2026"
    assert rules.range_label(None, [], now, UTC) == "Past week, 8 Dec to 15 Dec 2026"
    assert rules.range_label("day", ["2026-11", "2026-12"], now, UTC) == "Nov 2026, Dec 2026"


def test_render_orders_projects_and_tasks_and_marks_quiet_sessions():
    cards = [
        _card(session_id="a", title="Older", updated_at="2026-12-13T10:00:00+00:00"),
        _card(session_id="b", title="Newer", updated_at="2026-12-14T10:00:00+00:00"),
        _card(session_id="c", title="Zed task", project="bob-tools"),
        _card(
            session_id="d", title="Still on it", status="working", status_label="Working", quiet_minutes=40,
            latest_checkpoint={"state": "ok", "summary": "Halfway\nthere"},
        ),
    ]
    body = rules.build_report(cards, {}, {"b": "PR #3 merged"}, True, "project", UTC)
    text = rules.render_markdown(body, "Past week", "project")

    assert [p["name"] for p in body["projects"]] == ["alice-app", "bob-tools"]
    assert _titles(body["projects"][0], "completed") == ["Newer", "Older"]
    assert "- Mon 14 Dec, 10:00: Newer (PR #3 merged)" in text
    assert "- Still on it: Working, quiet for 40 min (feat/login)\n  - Halfway there\n" in text
    assert "login fails sometimes" in text


def test_handed_over_counts_as_completed_and_ongoing_is_left_out_by_default():
    cards = [_card(status="handed-over", status_label="Handed over"), _card(session_id="x", status="needs-you")]

    body = rules.build_report(cards, {}, {}, False, "project", UTC)

    assert (body["completed_count"], body["ongoing_count"]) == (1, 0)


def test_each_task_carries_its_follow_up_links():
    follow_up = {"waiting": {"id": 7, "title": "Flaky test"}, "continued_in": None, "continues": None}
    none = {"waiting": None, "continued_in": None, "continues": None}
    cards = [
        _card(status="handed-over", status_label="Handed over", follow_up=follow_up),
        _card(session_id="y"),
        _card(session_id="z", status="your-turn", status_label="Your turn", follow_up=follow_up, flag_count=2),
    ]

    section = rules.build_report(cards, {}, {}, True, "project", UTC)["projects"][0]

    assert {i["session_id"]: i["follow_up"] for i in section["completed"]} == {"mock-1": follow_up, "y": none}
    assert [i["follow_up"] for i in section["ongoing"]] == [follow_up]
    assert [i["flag_count"] for i in section["completed"] + section["ongoing"]] == [0, 0, 2]


def test_the_copied_report_uses_the_words_of_the_page():
    cards = [_card(status="needs-you", status_label="Needs you"), _card(session_id="x", project="bob-tools")]

    text = rules.render_markdown(rules.build_report(cards, {}, {}, True, "project", UTC), "Past week", "project")

    assert "## alice-app\n\n0 finished, 1 still going\n\n_No finished sessions in this range._\n\n### Still going" in text
    assert "## bob-tools\n\n1 finished, 0 still going\n\n### Finished" in text
    assert "completed" not in text.lower() and "ongoing" not in text


def test_an_empty_report_says_so():
    body = rules.build_report([], {}, {}, True, "project", UTC)

    assert rules.render_markdown(body, "Past day", "project") == "# Progress report: Past day\n\n_No sessions in this range._\n"


# ------------------------------------------------ the MCP tool


@pytest.fixture
def mcp(report):
    with TestClient(app_main.create_app(), base_url="http://localhost", client=("127.0.0.1", 50000)) as running:
        yield running


def _call(client, **arguments):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "get_progress_report", "arguments": arguments}}
    result = client.post("/api/mcp", json=body, headers=HEADERS).json()["result"]
    text = result["content"][0]["text"]
    return (None, text) if result.get("isError") else (json.loads(text), None)


def test_tool_returns_the_same_markdown_as_the_route(mcp):
    route = mcp.get("/api/progress-report?range=month&project=alpha&include_ongoing=true").json()

    body, error = _call(mcp, time_range="month", projects=["alpha"], include_ongoing=True)

    assert error is None
    assert body["markdown"] == route["markdown"]
    assert body["projects"] == route["projects"]


def test_tool_defaults_to_a_week_of_completed_tasks_and_takes_months(mcp):
    body, _ = _call(mcp)
    assert body["completed_count"] == 2 and body["ongoing_count"] == 0

    months, _ = _call(mcp, months=["2020-02"])
    assert months["range_label"] == "Feb 2020"


def test_tool_takes_a_status_and_accepts_completed_as_ended(mcp):
    ended, error = _call(mcp, status="ended", include_ongoing=True)
    completed, _ = _call(mcp, status="completed", include_ongoing=True)
    assert error is None and ended["markdown"] == completed["markdown"]
    assert ended["completed_count"] == 2 and ended["ongoing_count"] == 0

    ongoing, _ = _call(mcp, status="ongoing", include_ongoing=True)
    assert ongoing["completed_count"] == 0 and ongoing["ongoing_count"] == 2


def test_tool_refuses_a_status_it_does_not_list(mcp):
    body, error = _call(mcp, status="unknown")
    assert body is None and "status must be one of all, ongoing, ended, handed-over" in error


def test_tool_description_lists_the_status_values_and_no_unknown(mcp):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    tools = {t["name"]: t for t in mcp.post("/api/mcp", json=body, headers=HEADERS).json()["result"]["tools"]}
    report_text = tools["get_progress_report"]["description"]
    assert "'completed' is accepted as 'ended'" in report_text and "status" in tools["get_progress_report"]["inputSchema"]["properties"]
    assert "unknown" not in tools["list_live_sessions"]["description"].replace("is not one the Ledger knows", "")


@pytest.mark.parametrize(
    "arguments", [{"time_range": "year"}, {"months": ["2020-13"]}, {"time_range": "week", "months": ["2026-12"]}]
)
def test_tool_reports_a_bad_range(mcp, arguments):
    body, error = _call(mcp, **arguments)

    assert body is None and error
