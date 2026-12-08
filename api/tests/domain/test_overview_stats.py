from datetime import datetime
from pathlib import Path

import pytest

from app.repositories.db import history, snapshot
from app.repositories import claude_transcripts
from app.domain import overview_stats as overview
from app.repositories.claude_transcripts import ClaudeTranscript

_FROZEN_NOW = datetime(2024, 6, 15, 12, 0, 0)


class _FrozenDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        return _FROZEN_NOW if tz is None else _FROZEN_NOW.astimezone(tz)


@pytest.fixture(autouse=True)
def frozen_now(monkeypatch):
    monkeypatch.setattr(overview, "datetime", _FrozenDateTime)


def _transcript(
    started_at=None, updated_at=None, message_count=0, cost=0.0, project="proj", session_id="s",
    branch="main", path="x.jsonl", context=None, cost_source="estimated", cwd="/x", worktree="", scratch="",
):
    return ClaudeTranscript(
        session_id=session_id,
        path=Path(path),
        cwd=cwd,
        version="1.0",
        git_branch=branch,
        started_at=started_at,
        updated_at=updated_at,
        message_count=message_count,
        cost=cost,
        cost_source=cost_source,
        project=project,
        title="",
        last_message="",
        first_prompt="",
        context=context,
        worktree=worktree,
        scratch=scratch,
    )


# ---------------------------------------------------------------------------
# filter_by_range
# ---------------------------------------------------------------------------


def test_filter_all_time_returns_everything():
    transcripts = [_transcript(started_at=datetime(2020, 1, 1))]
    assert overview.filter_by_range(transcripts, "All time") == transcripts


def test_filter_today_includes_only_todays_local_date():
    today_t = _transcript(started_at=datetime(2024, 6, 15, 9, 0, 0))
    yesterday_t = _transcript(started_at=datetime(2024, 6, 14, 23, 59, 0))
    assert overview.filter_by_range([today_t, yesterday_t], "Today") == [today_t]


def test_filter_yesterday_excludes_today():
    today_t = _transcript(started_at=datetime(2024, 6, 15, 0, 1, 0))
    yesterday_t = _transcript(started_at=datetime(2024, 6, 14, 12, 0, 0))
    assert overview.filter_by_range([today_t, yesterday_t], "Yesterday") == [yesterday_t]


def test_filter_past_week_is_seven_calendar_days_inclusive():
    in_range = _transcript(started_at=datetime(2024, 6, 9, 0, 0, 0))  # 6 days ago
    out_of_range = _transcript(started_at=datetime(2024, 6, 8, 23, 59, 0))  # 7 days ago
    assert overview.filter_by_range([in_range, out_of_range], "Past week") == [in_range]


def test_filter_falls_back_to_updated_at_when_no_started_at():
    t = _transcript(started_at=None, updated_at=datetime(2024, 6, 15, 9, 0, 0))
    assert overview.filter_by_range([t], "Today") == [t]


def test_filter_skips_transcript_with_no_timestamps():
    t = _transcript(started_at=None, updated_at=None)
    assert overview.filter_by_range([t], "Today") == []


# ---------------------------------------------------------------------------
# filter_by_project
# ---------------------------------------------------------------------------


def test_filter_by_project_matches_the_folder_not_the_project_name():
    # Both projects are displayed as "app", but filed under different folders.
    one = _transcript(project="app", path="projects/-h-one-app/s1.jsonl")
    other = _transcript(project="app", path="projects/-h-other-app/s2.jsonl")
    assert overview.filter_by_project([one, other], "-h-one-app") == [one]
    assert overview.filter_by_project([one, other], "-h-other-app") == [other]


def test_filter_by_project_counts_a_worktree_session_for_its_repo():
    repo = "/h/ledger"
    own = _transcript(path="projects/-h-ledger/s1.jsonl", cwd=repo)
    worktree = _transcript(
        project="ledger", path="projects/-h-ledger--claude-worktrees-fix/s2.jsonl",
        cwd=f"{repo}/.claude/worktrees/fix", worktree="fix",
    )
    same_named_elsewhere = _transcript(
        project="ledger", path="projects/-o-ledger--claude-worktrees-fix/s3.jsonl",
        cwd="/o/ledger/.claude/worktrees/fix", worktree="fix",
    )
    plain = [own, worktree, same_named_elsewhere]
    assert overview.filter_by_project(plain, "-h-ledger") == [own, worktree]
    assert overview.filter_by_project(plain, "-o-ledger") == [same_named_elsewhere]
    # The worktree's own folder is not a project.
    assert overview.filter_by_project(plain, "-h-ledger--claude-worktrees-fix") == []


def test_filter_by_project_with_no_match_is_empty():
    assert overview.filter_by_project([_transcript(path="projects/-h-a/s.jsonl")], "-h-b") == []


# ---------------------------------------------------------------------------
# group_totals
# ---------------------------------------------------------------------------

by_project = overview.GROUP_KEYS["project"]
by_branch = overview.GROUP_KEYS["branch"]
by_worktree = overview.GROUP_KEYS["worktree"]


def test_group_totals_empty_returns_empty_list():
    assert overview.group_totals([], by_project) == []


def test_group_totals_aggregates_per_project():
    transcripts = [
        _transcript(project="a", message_count=10, cost=1.0),
        _transcript(project="a", message_count=5, cost=0.5),
        _transcript(project="b", message_count=3, cost=0.25),
    ]
    rows = {row["group"]: row for row in overview.group_totals(transcripts, by_project)}
    assert rows["a"]["sessions"] == 2
    assert rows["a"]["messages"] == 15
    assert rows["a"]["cost"] == pytest.approx(1.5)
    assert rows["b"]["sessions"] == 1


def test_group_totals_folds_tail_into_other_ranked_by_sessions():
    # 3 sessions for "a", 2 for "b", 1 each for c/d/e -> top_n=2 keeps a, b.
    transcripts = (
        [_transcript(project="a")] * 3
        + [_transcript(project="b")] * 2
        + [_transcript(project="c")]
        + [_transcript(project="d")]
        + [_transcript(project="e")]
    )
    rows = overview.group_totals(transcripts, by_project, top_n=2)
    assert [row["group"] for row in rows] == ["a", "b", "Other"]
    assert rows[2]["sessions"] == 3  # c + d + e


def test_group_totals_with_ten_projects_shows_seven_plus_other():
    # Projects p0..p9 with 10, 9, ... 1 sessions: the seven busiest stay, p7..p9 fold.
    transcripts = [
        _transcript(project=f"p{i}", message_count=1, cost=1.0)
        for i in range(10)
        for _ in range(10 - i)
    ]
    rows = overview.group_totals(transcripts, by_project)
    assert [row["group"] for row in rows] == [f"p{i}" for i in range(7)] + ["Other"]
    assert rows[-1]["sessions"] == 3 + 2 + 1
    assert rows[-1]["messages"] == 6


def test_group_totals_sums_context_tokens_per_group():
    transcripts = [
        _transcript(project="a", context=1000),
        _transcript(project="a", context=500),
        _transcript(project="b", context=2000),
    ]
    rows = {row["group"]: row for row in overview.group_totals(transcripts, by_project)}
    assert rows["a"]["tokens"] == 1500
    assert rows["b"]["tokens"] == 2000


def test_group_totals_treats_a_missing_context_as_zero_tokens():
    rows = overview.group_totals([_transcript(project="a", context=None)], by_project)
    assert rows[0]["tokens"] == 0


def test_group_totals_share_sums_to_100():
    transcripts = [_transcript(project="a")] * 3 + [_transcript(project="b")]
    rows = {row["group"]: row for row in overview.group_totals(transcripts, by_project)}
    assert rows["a"]["share"] == pytest.approx(75.0)
    assert rows["b"]["share"] == pytest.approx(25.0)


def test_group_totals_normalizes_each_measure_to_its_own_peak():
    transcripts = [
        _transcript(project="a", message_count=100, cost=1.0),
        _transcript(project="b", message_count=50, cost=4.0),
    ]
    rows = {row["group"]: row for row in overview.group_totals(transcripts, by_project)}
    assert rows["a"]["messages_pct"] == pytest.approx(100.0)
    assert rows["b"]["messages_pct"] == pytest.approx(50.0)
    assert rows["a"]["cost_pct"] == pytest.approx(25.0)
    assert rows["b"]["cost_pct"] == pytest.approx(100.0)


def test_group_totals_with_all_zero_measures_does_not_divide_by_zero():
    rows = overview.group_totals([_transcript(project="a")], by_project)
    assert rows[0]["messages_pct"] == 0
    assert rows[0]["cost_pct"] == 0


def test_group_totals_by_branch_counts_a_session_under_its_recorded_branch():
    transcripts = [
        _transcript(branch="main", message_count=4),
        _transcript(branch="main", message_count=6),
        _transcript(branch="dev", message_count=1),
    ]
    rows = {row["group"]: row for row in overview.group_totals(transcripts, by_branch)}
    assert rows["main"]["sessions"] == 2
    assert rows["main"]["messages"] == 10
    assert rows["dev"]["sessions"] == 1


def test_group_totals_by_branch_labels_a_missing_branch():
    rows = overview.group_totals([_transcript(branch="")], by_branch)
    assert [row["group"] for row in rows] == ["(no branch)"]


def test_group_totals_by_branch_folds_the_tail_into_other():
    transcripts = [
        _transcript(branch=f"b{i}") for i in range(10) for _ in range(10 - i)
    ]
    rows = overview.group_totals(transcripts, by_branch)
    assert [row["group"] for row in rows] == [f"b{i}" for i in range(7)] + ["Other"]
    assert rows[-1]["sessions"] == 3 + 2 + 1


def test_group_totals_by_worktree_puts_a_worktree_session_over_its_branch():
    transcripts = [
        _transcript(branch="worktree-fix", worktree="fix"),
        _transcript(branch="main"),
        _transcript(branch=""),
    ]
    groups = {row["group"] for row in overview.group_totals(transcripts, by_worktree)}
    assert groups == {"wt fix", "main", "(no branch)"}


def test_group_totals_by_worktree_ignores_a_branch_switch_inside_the_worktree():
    transcripts = [
        _transcript(branch="feat/x", worktree="fix"),
        _transcript(branch="worktree-fix", worktree="fix"),
    ]
    rows = overview.group_totals(transcripts, by_worktree)
    assert [(row["group"], row["sessions"]) for row in rows] == [("wt fix", 2)]


def test_group_totals_by_worktree_keeps_a_branch_and_a_worktree_of_one_name_apart():
    transcripts = [_transcript(branch="fix"), _transcript(branch="other", worktree="fix")]
    groups = {row["group"] for row in overview.group_totals(transcripts, by_worktree)}
    assert groups == {"fix", "wt fix"}


def test_group_totals_by_worktree_makes_a_scratch_run_its_own_entry():
    transcripts = [
        _transcript(branch="main", scratch="smoke"),
        _transcript(branch="other", scratch="smoke"),
        _transcript(branch="main"),
    ]
    rows = {row["group"]: row["sessions"] for row in overview.group_totals(transcripts, by_worktree)}
    assert rows == {"scratch smoke": 2, "main": 1}


def test_group_totals_by_worktree_keeps_a_branch_and_a_scratch_run_of_one_name_apart():
    transcripts = [_transcript(branch="smoke"), _transcript(branch="main", scratch="smoke")]
    groups = {row["group"] for row in overview.group_totals(transcripts, by_worktree)}
    assert groups == {"smoke", "scratch smoke"}


def test_summary_counts_a_scratch_session_under_its_repo_project():
    transcripts = [
        _transcript(project="repo", session_id="a"),
        _transcript(project="repo", session_id="b", scratch="smoke"),
    ]
    assert overview.summary(transcripts)["projects"] == 1


def test_group_totals_by_worktree_folds_mixed_streams_into_other():
    transcripts = [
        _transcript(branch=f"b{i}") for i in range(5) for _ in range(10 - i)
    ] + [_transcript(worktree=f"w{i}") for i in range(5) for _ in range(5 - i)]
    rows = overview.group_totals(transcripts, by_worktree)
    assert len(rows) == 8 and rows[-1]["group"] == "Other"
    assert rows[-1]["sessions"] == 3 + 2 + 1  # w2, w3, w4


# ---------------------------------------------------------------------------
# time_of_day_activity
# ---------------------------------------------------------------------------


def test_time_of_day_activity_with_no_transcripts_zero_fills_all_48_blocks():
    rows = overview.time_of_day_activity([])
    assert len(rows) == 48
    assert sum(row["sessions"] for row in rows) == 0
    assert sum(row["messages"] for row in rows) == 0


def test_time_of_day_activity_buckets_by_local_start_half_hour():
    transcripts = [
        _transcript(started_at=datetime(2024, 6, 15, 9, 0, 0), message_count=4),
        _transcript(started_at=datetime(2024, 6, 15, 9, 29, 59), message_count=6),
        _transcript(started_at=datetime(2024, 6, 15, 9, 30, 0), message_count=3),
        _transcript(started_at=datetime(2024, 6, 15, 14, 0, 0), message_count=2),
    ]
    rows = {row["label"]: row for row in overview.time_of_day_activity(transcripts)}
    assert rows["9:00am"]["sessions"] == 2
    assert rows["9:00am"]["messages"] == 10
    assert rows["9:30am"]["sessions"] == 1
    assert rows["2:00pm"]["sessions"] == 1


def test_time_of_day_activity_trims_and_zero_fills_between_first_and_last_active_block():
    transcripts = [
        _transcript(started_at=datetime(2024, 6, 15, 9, 30, 0)),
        _transcript(started_at=datetime(2024, 6, 15, 11, 0, 0)),
    ]
    rows = overview.time_of_day_activity(transcripts)
    assert [row["label"] for row in rows] == ["9:30am", "10:00am", "10:30am", "11:00am"]
    assert [row["sessions"] for row in rows] == [1, 0, 0, 1]
    assert [row["minute"] for row in rows] == [570, 600, 630, 660]


def test_time_of_day_activity_can_bucket_by_hour():
    transcripts = [
        _transcript(started_at=datetime(2024, 6, 15, 9, 0, 0), message_count=4),
        _transcript(started_at=datetime(2024, 6, 15, 9, 45, 0), message_count=6),
        _transcript(started_at=datetime(2024, 6, 15, 11, 10, 0), message_count=3),
    ]
    rows = overview.time_of_day_activity(transcripts, 60)
    assert [row["label"] for row in rows] == ["9:00am", "10:00am", "11:00am"]
    assert [row["minute"] for row in rows] == [540, 600, 660]
    assert [row["sessions"] for row in rows] == [2, 0, 1]
    assert [row["messages"] for row in rows] == [10, 0, 3]
    assert len(overview.time_of_day_activity([], 60)) == 24


def test_time_of_day_activity_skips_transcript_with_no_timestamps():
    t = _transcript(started_at=None, updated_at=None)
    assert sum(row["sessions"] for row in overview.time_of_day_activity([t])) == 0


# ---------------------------------------------------------------------------
# format_duration / format_bucket
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "seconds,expected",
    [(0, "—"), (-5, "—"), (45, "45s"), (125, "2m 5s"), (3665, "1h 1m")],
)
def test_format_duration(seconds, expected):
    assert overview.format_duration(seconds) == expected


@pytest.mark.parametrize(
    "minute,expected",
    [(0, "12:00am"), (570, "9:30am"), (720, "12:00pm"), (810, "1:30pm"), (1410, "11:30pm")],
)
def test_format_bucket(minute, expected):
    assert overview.format_bucket(minute) == expected


# ---------------------------------------------------------------------------
# summary
# ---------------------------------------------------------------------------


def test_summary_counts_and_names_the_extreme_sessions():
    transcripts = [
        _transcript(
            project="a", session_id="quick", message_count=4, cost=0.5, branch="main", context=1000,
            started_at=datetime(2024, 6, 15, 9, 0, 0), updated_at=datetime(2024, 6, 15, 9, 0, 30),
            cost_source="estimated",
        ),
        _transcript(
            project="b", session_id="slow", message_count=6, cost=2.0, branch="dev", context=3000,
            started_at=datetime(2024, 6, 15, 10, 0, 0), updated_at=datetime(2024, 6, 15, 11, 1, 0),
            cost_source="exact",
        ),
    ]
    result = overview.summary(transcripts)
    assert result["projects"] == 2
    assert result["branches"] == 2
    assert result["sessions"] == 2
    assert result["messages"] == 10
    assert result["avg_messages_per_session"] == pytest.approx(5.0)
    assert result["duration"]["longest"]["label"] == "1h 1m"
    assert (result["duration"]["longest"]["project"], result["duration"]["longest"]["session_id"]) == ("b", "slow")
    assert result["duration"]["shortest"]["session_id"] == "quick"
    assert result["cost"]["most_expensive"]["label"] == "$2.00"
    assert result["cost"]["most_expensive"]["session_id"] == "slow"
    assert result["cost"]["most_expensive"]["cost_source"] == "exact"
    assert result["cost"]["most_expensive"]["unpriced_models"] == []
    assert result["cost"]["most_expensive"]["cost_state_flagged"] is False
    assert result["cost"]["cheapest"]["session_id"] == "quick"
    assert result["cost"]["cheapest"]["cost_source"] == "estimated"
    assert result["cost"]["total"]["label"] == "$2.50"
    assert result["cost"]["average"]["label"] == "$1.25"
    assert result["tokens"]["total"] == 4000
    assert result["tokens"]["average"] == pytest.approx(2000.0)
    assert result["tokens"]["most"]["amount"] == 3000
    assert result["tokens"]["most"]["session_id"] == "slow"
    assert result["tokens"]["least"]["amount"] == 1000
    assert result["tokens"]["least"]["session_id"] == "quick"


def test_summary_tokens_ignores_transcripts_with_no_context_recorded():
    transcripts = [_transcript(session_id="a", context=None), _transcript(session_id="b", context=500)]
    result = overview.summary(transcripts)
    assert result["tokens"]["total"] == 500
    assert result["tokens"]["average"] == pytest.approx(500.0)
    assert result["tokens"]["most"]["session_id"] == "b"
    assert result["tokens"]["least"]["session_id"] == "b"


def test_summary_of_nothing_is_placeholders_not_errors():
    result = overview.summary([])
    assert result["sessions"] == 0
    assert result["branches"] == 0
    assert result["avg_messages_per_session"] is None
    assert result["duration"]["longest"]["label"] == "—"
    assert result["duration"]["longest"]["session_id"] is None
    assert result["cost"]["most_expensive"]["label"] == "$0.00"
    assert result["cost"]["most_expensive"]["cost_source"] is None
    assert result["cost"]["most_expensive"]["unpriced_models"] == []
    assert result["cost"]["most_expensive"]["cost_state_flagged"] is False
    assert result["tokens"]["total"] == 0
    assert result["tokens"]["average"] == 0
    assert result["tokens"]["most"]["amount"] == 0
    assert result["tokens"]["most"]["session_id"] is None


# ---------------------------------------------------------------------------
# overview
# ---------------------------------------------------------------------------


def test_available_ranges_lists_only_ranges_with_a_session_in_display_order():
    today = overview.datetime.now().astimezone()
    assert overview.available_ranges([]) == []
    assert overview.available_ranges([_transcript(started_at=datetime(2020, 1, 1))]) == ["All time"]
    assert overview.available_ranges([_transcript(started_at=today)]) == [
        "All time",
        "Today",
        "Past week",
        "Past month",
        "Past quarter",
        "Past year",
    ]


def test_overview_for_an_empty_range_is_an_empty_state_not_an_error():
    old = _transcript(started_at=datetime(2020, 1, 1))
    assert overview.overview([old], "Yesterday") == {
        "range": "Yesterday",
        "empty": True,
        "available_ranges": ["All time"],
    }


def test_overview_group_order_matches_group_rows():
    transcripts = [_transcript(project="a")] * 2 + [_transcript(project="b")]
    result = overview.overview(transcripts, "All time")
    assert result["empty"] is False
    assert result["group_order"] == [row["group"] for row in result["groups"]] == ["a", "b"]


def test_summary_counts_worktrees_apart_from_branches():
    transcripts = [
        _transcript(branch="worktree-a", worktree="a"),
        _transcript(branch="worktree-a", worktree="a"),
        _transcript(branch="worktree-b", worktree="b"),
        _transcript(branch="main"),
    ]
    result = overview.summary(transcripts)
    assert result["worktrees"] == 2
    assert result["branches"] == 3


def test_overview_can_group_by_branch():
    transcripts = [_transcript(branch="main")] * 2 + [_transcript(branch="dev")]
    result = overview.overview(transcripts, "All time", group_by="branch")
    assert result["group_order"] == ["main", "dev"]


def test_overview_scoped_to_a_project_folder_ignores_the_others():
    mine = _transcript(project="app", path="projects/-h-one-app/s1.jsonl", message_count=3)
    other = _transcript(project="app", path="projects/-h-other-app/s2.jsonl", message_count=9)
    result = overview.overview([mine, other], "All time", "-h-one-app")
    assert result["summary"]["sessions"] == 1
    assert result["summary"]["messages"] == 3
    assert result["groups"][0]["sessions"] == 1


def test_overview_scoped_to_a_project_with_nothing_in_range_is_empty():
    old = _transcript(started_at=datetime(2020, 1, 1), path="projects/-h-a/s.jsonl")
    assert overview.overview([old], "Yesterday", "-h-a") == {
        "range": "Yesterday",
        "empty": True,
        "available_ranges": ["All time"],
    }


def test_overview_activity_buckets_are_unchanged_by_grouping():
    t = _transcript(started_at=datetime(2024, 6, 15, 9, 30), message_count=2)
    by_project_result = overview.overview([t], "All time")["activity"]
    by_branch_result = overview.overview([t], "All time", group_by="branch")["activity"]
    assert by_project_result == by_branch_result == overview.time_of_day_activity([t])


# ---------------------------------------------------------------------------
# A history-only (pruned-from-disk) session flows through claude_transcripts.
# load_transcripts() into overview() unchanged - no code here is aware of
# history.db at all.
# ---------------------------------------------------------------------------


def _history_only_row(session_id="pruned", **overrides):
    row = {
        "session_id": session_id,
        "path": Path("/tmp/some/pruned.jsonl"),
        "cwd": "/tmp/some",
        "version": "1.0.0",
        "git_branch": "main",
        "started_at": datetime(2024, 6, 15, 9, 0, 0),
        "updated_at": datetime(2024, 6, 15, 9, 5, 0),
        "message_count": 4,
        "cost": 0.5,
        "cost_source": "estimated",
        "unpriced_models": [],
        "cost_state_flagged": False,
        "context": 1000,
        "project": "some",
        "title": "",
        "last_message": "",
        "first_prompt": "",
    }
    row.update(overrides)
    return row


def test_overview_counts_a_history_only_session_with_unmodified_code(isolated_db, write_config):
    write_config(isolated_db / "claude.json", {})
    snapshot.refresh()  # nothing left on disk - the session only exists in history.db
    history.upsert_history_transcripts([_history_only_row()])

    transcripts = claude_transcripts.load_transcripts()
    result = overview.overview(transcripts, "All time")

    assert result["empty"] is False
    assert result["summary"]["sessions"] == 1
    assert result["summary"]["messages"] == 4
    assert [row["group"] for row in result["groups"]] == ["some"]
    assert result["groups"][0]["sessions"] == 1
