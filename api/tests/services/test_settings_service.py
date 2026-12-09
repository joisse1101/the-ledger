"""Saving the worktree folders takes effect at once in both stores, and invalid lists are refused."""

import json

import pytest
from log_events import events

from app.repositories import claude_transcripts, settings_store
from app.repositories.db import history, paths, snapshot
from app.services import settings_service
from app.services.errors import InvalidInput, OperationFailed

WORKTREE = "/home/x/the-ledger/.trees/fix-nav"


def _pruned_row(session_id: str, cwd: str) -> dict:
    return {
        "session_id": session_id, "path": f"/gone/{session_id}.jsonl", "cwd": cwd, "version": "1",
        "git_branch": "main", "started_at": None, "updated_at": None, "message_count": 1,
        "cost": 0.0, "cost_source": "estimated", "unpriced_models": [], "cost_state_flagged": False,
        "context": None, "project": "fix-nav", "title": "", "last_message": "", "first_prompt": "",
    }


@pytest.fixture
def trees_sessions(isolated_db, write_config, write_transcript):
    """One `.trees` session on disk and one only in history, both filed as a `fix-nav` project."""
    write_config(isolated_db / "claude.json", {})
    write_transcript(
        isolated_db / "projects" / paths.sanitize_project_path(WORKTREE) / "live.jsonl",
        [{"type": "user", "timestamp": "2024-01-01T10:00:00Z", "cwd": WORKTREE, "sessionId": "live"}],
    )
    history.upsert_history_transcripts([_pruned_row("pruned", WORKTREE)])
    snapshot.refresh()


def _attribution():
    return {t.session_id: (t.project, t.worktree) for t in claude_transcripts.load_transcripts()}


def test_adding_then_removing_a_folder_moves_sessions_and_back(trees_sessions):
    before = _attribution()
    assert before == {"live": ("fix-nav", ""), "pruned": ("fix-nav", "")}

    settings_service.save_settings([".trees"], None)
    assert _attribution() == {"live": ("the-ledger", "fix-nav"), "pruned": ("the-ledger", "fix-nav")}

    settings_service.save_settings([], None)
    assert _attribution() == before


def test_the_list_starts_with_the_built_in_folder(isolated_settings):
    assert settings_service.get_worktree_folders() == [settings_service.WorktreeFolder(".claude/worktrees", True)]


def test_saved_folders_are_normalised_and_kept_in_order(isolated_db):
    settings_service.save_settings(["tools\\wt\\", ".trees"], None)
    folders = settings_service.get_worktree_folders()
    assert [(f.path, f.built_in) for f in folders] == [
        (".claude/worktrees", True), ("tools/wt", False), (".trees", False)
    ]
    assert settings_store.load_worktree_folders() == ("tools/wt", ".trees")


@pytest.mark.parametrize(
    ("folders", "reason"),
    [
        (["../shared"], "inside the repo"),
        (["C:/trees"], "inside the repo"),
        ([".trees", ".trees/"], "already listed"),
        ([".claude/worktrees"], "already listed"),
        ([""], "Enter a folder"),
    ],
)
def test_an_invalid_list_is_refused_and_nothing_changes(isolated_db, folders, reason):
    settings_store.save_worktree_folders([".trees"])
    with pytest.raises(InvalidInput, match=reason):
        settings_service.save_settings(folders, None)
    assert settings_store.load_worktree_folders() == (".trees",)


def test_the_widget_number_defaults_to_five(isolated_settings):
    assert settings_service.get_max_projects() == 5


def test_saving_the_widget_number_leaves_the_folders_and_the_stores_alone(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], None)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, 3)

    assert settings_service.get_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert reconciled == []


def test_saving_over_an_unreadable_settings_file_fails_and_names_the_file(isolated_settings):
    isolated_settings.write_text("{not json", encoding="utf-8")
    with pytest.raises(OperationFailed, match="settings.json"):
        settings_service.save_settings(None, 3)
    assert isolated_settings.read_text(encoding="utf-8") == "{not json"


def test_saving_folders_leaves_the_widget_number(isolated_db):
    settings_service.save_settings(None, 3)
    settings_service.save_settings([".trees"], None)
    assert settings_service.get_max_projects() == 3


@pytest.mark.parametrize("value", [0, 11, -1, 2.5, True, "3", [3]])
def test_an_invalid_widget_number_is_refused_and_nothing_changes(isolated_db, value):
    settings_service.save_settings(None, 4)
    with pytest.raises(InvalidInput):
        settings_service.save_settings(None, value)
    assert settings_service.get_max_projects() == 4


def test_the_afk_minutes_default_to_thirty(isolated_settings):
    assert settings_service.get_afk_minutes() == 30


def test_saving_the_afk_minutes_changes_only_them(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], 3)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, None, 10)

    assert settings_service.get_afk_minutes() == 10
    assert settings_service.get_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert reconciled == []


def test_saving_folders_and_max_projects_leaves_the_afk_minutes(isolated_db):
    settings_service.save_settings(None, None, 10)
    settings_service.save_settings([".trees"], 3)
    assert settings_service.get_afk_minutes() == 10


@pytest.mark.parametrize("value", [0, 241, -1, 7.5, True, "30", [30]])
def test_invalid_afk_minutes_are_refused_and_nothing_changes(isolated_db, value):
    settings_service.save_settings(None, None, 20)
    with pytest.raises(InvalidInput, match="whole number"):
        settings_service.save_settings(None, None, value)
    assert settings_service.get_afk_minutes() == 20


def test_bad_afk_minutes_stop_valid_folders_and_max_projects_from_being_saved(isolated_db):
    with pytest.raises(InvalidInput):
        settings_service.save_settings([".trees"], 3, 999)
    assert settings_store.load_worktree_folders() == ()
    assert settings_service.get_max_projects() == 5


def test_a_bad_number_stops_valid_folders_from_being_saved(isolated_db):
    with pytest.raises(InvalidInput):
        settings_service.save_settings([".trees"], 99)
    assert settings_store.load_worktree_folders() == ()


def test_the_break_minutes_default_to_sixty(isolated_settings):
    assert settings_service.get_break_minutes() == 60


def test_saving_the_break_minutes_changes_only_them(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], 3, 10)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, None, None, 45)

    assert settings_service.get_break_minutes() == 45
    assert settings_service.get_afk_minutes() == 10
    assert settings_service.get_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert reconciled == []


def test_saving_the_other_settings_leaves_the_break_minutes(isolated_db):
    settings_service.save_settings(None, None, None, 45)
    settings_service.save_settings([".trees"], 3, 10)
    assert settings_service.get_break_minutes() == 45


@pytest.mark.parametrize("value", [0, 241, -1, 7.5, True, "60", [60]])
def test_invalid_break_minutes_are_refused_and_nothing_changes(isolated_db, value):
    settings_service.save_settings(None, None, None, 20)
    with pytest.raises(InvalidInput, match="whole number"):
        settings_service.save_settings(None, None, None, value)
    assert settings_service.get_break_minutes() == 20


def test_bad_break_minutes_stop_the_other_settings_from_being_saved(isolated_db):
    with pytest.raises(InvalidInput):
        settings_service.save_settings([".trees"], 3, 10, 999)
    assert settings_store.load_worktree_folders() == ()
    assert settings_service.get_afk_minutes() == 30


def test_the_remote_mode_hours_default_to_eight_and_seconds_follow(isolated_settings):
    assert settings_service.get_remote_mode_hours() == 8
    assert settings_service.get_remote_mode_seconds() == 8 * 3600


def test_saving_the_remote_hours_changes_only_them(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], 3, 10, 45)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, None, None, None, 12)

    assert settings_service.get_remote_mode_hours() == 12
    assert settings_service.get_remote_mode_seconds() == 12 * 3600
    assert settings_service.get_break_minutes() == 45
    assert settings_service.get_afk_minutes() == 10
    assert settings_service.get_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert reconciled == []


def test_saving_the_other_settings_leaves_the_remote_hours(isolated_db):
    settings_service.save_settings(None, None, None, None, 12)
    settings_service.save_settings([".trees"], 3, 10, 45)
    assert settings_service.get_remote_mode_hours() == 12


@pytest.mark.parametrize("value", [0, 25, -1, 1.5, True, "3", [3]])
def test_invalid_remote_hours_are_refused_and_nothing_changes(isolated_db, value):
    settings_service.save_settings(None, None, None, None, 6)
    with pytest.raises(InvalidInput):
        settings_service.save_settings(None, None, None, None, value)
    assert settings_service.get_remote_mode_hours() == 6


def test_bad_remote_hours_stop_the_other_settings_from_being_saved(isolated_db):
    with pytest.raises(InvalidInput):
        settings_service.save_settings([".trees"], 3, 10, 45, 99)
    assert settings_store.load_worktree_folders() == ()
    assert settings_service.get_afk_minutes() == 30
    assert settings_service.get_break_minutes() == 60
    assert settings_service.get_max_projects() == 5
    assert settings_service.get_remote_mode_hours() == 8


def test_the_scratch_list_starts_with_a_removable_scratch_folder(isolated_settings):
    assert [(f.path, f.built_in) for f in settings_service.get_scratch_folders()] == [(".scratch", False)]


def test_saved_scratch_folders_are_normalised_and_an_empty_list_is_kept(isolated_db):
    settings_service.save_settings(None, None, raw_scratch_folders=["tools\\scratch\\"])
    assert [f.path for f in settings_service.get_scratch_folders()] == ["tools/scratch"]

    settings_service.save_settings(None, None, raw_scratch_folders=[])
    assert settings_service.get_scratch_folders() == []


@pytest.mark.parametrize(
    ("folders", "reason"),
    [
        (["../shared"], "inside the repo"),
        (["C:/scratch"], "inside the repo"),
        ([".s", ".s/"], "already listed"),
        ([""], "Enter a folder"),
        ([".trees"], "already a worktree folder"),
        ([".claude/worktrees"], "already a worktree folder"),
    ],
)
def test_an_invalid_scratch_list_is_refused_and_nothing_changes(isolated_db, folders, reason):
    settings_store.save_worktree_folders([".trees"])
    settings_store.save_scratch_folders([".keep"])
    with pytest.raises(InvalidInput, match=reason):
        settings_service.save_settings(None, None, raw_scratch_folders=folders)
    assert settings_store.load_scratch_folders() == (".keep",)
    assert settings_store.load_worktree_folders() == (".trees",)


def test_a_worktree_folder_already_saved_as_scratch_is_refused(isolated_db):
    with pytest.raises(InvalidInput, match="already a scratch folder"):
        settings_service.save_settings([".scratch"], None)
    assert settings_store.load_worktree_folders() == ()


def test_the_same_folder_in_both_lists_of_one_request_is_refused_and_nothing_is_saved(isolated_db):
    with pytest.raises(InvalidInput, match="already a"):
        settings_service.save_settings([".shared"], None, raw_scratch_folders=[".shared"])
    assert settings_store.load_worktree_folders() == ()
    assert settings_store.load_scratch_folders() == (".scratch",)


def test_moving_a_folder_between_lists_in_one_request_is_accepted(isolated_db):
    settings_service.save_settings(None, None, raw_scratch_folders=[".shared"])
    settings_service.save_settings([".shared"], None, raw_scratch_folders=[])
    assert settings_store.load_worktree_folders() == (".shared",)
    assert settings_store.load_scratch_folders() == ()


def test_saving_both_lists_reconciles_history_and_the_snapshot_once(isolated_db, monkeypatch):
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings([".trees"], None, raw_scratch_folders=[".spikes"])

    assert reconciled == ["history", "snapshot"]
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_scratch_folders() == (".spikes",)


def test_saving_only_scratch_folders_reconciles_and_leaves_worktree_folders(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], None)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, None, raw_scratch_folders=[])

    assert reconciled == ["history", "snapshot"]
    assert settings_store.load_worktree_folders() == (".trees",)


def test_the_terminal_max_sessions_default_to_four(isolated_settings):
    assert settings_service.get_terminal_max_sessions() == 4


def test_saving_the_terminal_max_sessions_changes_only_them(isolated_db, monkeypatch):
    settings_service.save_settings([".trees"], 3, 10, 45, 12)
    reconciled = []
    monkeypatch.setattr(history, "correct_placement_rows", lambda: reconciled.append("history"))
    monkeypatch.setattr(snapshot, "refresh", lambda: reconciled.append("snapshot"))

    settings_service.save_settings(None, None, raw_terminal_max_sessions=6)

    assert settings_service.get_terminal_max_sessions() == 6
    assert settings_service.get_remote_mode_hours() == 12
    assert settings_service.get_break_minutes() == 45
    assert settings_service.get_afk_minutes() == 10
    assert settings_service.get_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert reconciled == []


def test_saving_the_other_settings_leaves_the_terminal_max_sessions(isolated_db):
    settings_service.save_settings(None, None, raw_terminal_max_sessions=6)
    settings_service.save_settings([".trees"], 3, 10, 45, 12)
    assert settings_service.get_terminal_max_sessions() == 6


@pytest.mark.parametrize("value", [0, 11, -1, 2.5, True, "3", [3]])
def test_invalid_terminal_max_sessions_are_refused_and_nothing_changes(isolated_db, value):
    settings_service.save_settings(None, None, raw_terminal_max_sessions=6)
    with pytest.raises(InvalidInput):
        settings_service.save_settings(None, None, raw_terminal_max_sessions=value)
    assert settings_service.get_terminal_max_sessions() == 6


def test_bad_terminal_max_sessions_stop_the_other_settings_from_being_saved(isolated_db):
    with pytest.raises(InvalidInput):
        settings_service.save_settings([".trees"], 3, 10, 45, 12, raw_terminal_max_sessions=99)
    assert settings_store.load_worktree_folders() == ()
    assert settings_service.get_remote_mode_hours() == 8
    assert settings_service.get_terminal_max_sessions() == 4


def test_saving_logs_one_event_naming_the_settings_and_not_their_values(isolated_db, logged):
    settings_service.save_settings(["distinct-folder-name"], 9, None, 237, 19)

    assert events(logged) == [
        (
            "settings.save",
            "INFO",
            {"changed": ["worktree_folders", "widget_max_projects", "widget_break_minutes", "remote_mode_hours"]},
        )
    ]
    # Body and attributes only: a timestamp can hold any digits.
    dump = json.dumps([[line["body"], line["attributes"]] for line in logged])
    assert "distinct-folder-name" not in dump
    assert "237" not in dump
    assert "19" not in dump


def test_saving_scratch_folders_and_terminal_sessions_names_those_settings_and_not_their_values(isolated_db, logged):
    settings_service.save_settings(None, None, raw_scratch_folders=["distinct-scratch-name"], raw_terminal_max_sessions=7)

    assert events(logged) == [("settings.save", "INFO", {"changed": ["scratch_folders", "terminal_max_sessions"]})]
    dump = json.dumps([[line["body"], line["attributes"]] for line in logged])
    assert "distinct-scratch-name" not in dump


def test_an_empty_folder_list_still_counts_as_a_saved_setting(isolated_db, logged):
    settings_service.save_settings([], None)
    assert events(logged) == [("settings.save", "INFO", {"changed": ["worktree_folders"]})]


def test_saving_only_the_break_minutes_names_only_that_setting(isolated_db, logged):
    settings_service.save_settings(None, None, None, 45)
    assert events(logged) == [("settings.save", "INFO", {"changed": ["widget_break_minutes"]})]


@pytest.mark.parametrize("args", [(["../shared"], None), ([".trees"], 99), (None, None, 999), (None, None, None, 0), (None, None, None, None, 99)])
def test_an_invalid_save_logs_no_save_event(isolated_db, logged, args):
    with pytest.raises(InvalidInput):
        settings_service.save_settings(*args)
    assert events(logged) == []


def test_a_refused_save_logs_a_warning_and_no_save_event_and_keeps_the_message(isolated_settings, logged):
    isolated_settings.write_text("{not json", encoding="utf-8")
    with pytest.raises(OperationFailed) as raised:
        settings_service.save_settings(None, 3)
    assert "settings.json" in str(raised.value)
    # The save reads the saved scratch folders to validate the request, so the unreadable file is logged first.
    assert events(logged) == [
        ("settings.unreadable", "WARNING", {"name": "settings.json", "error_type": "JSONDecodeError"}),
        ("settings.save_refused", "WARNING", {"error_type": "JSONDecodeError"}),
    ]
    assert str(isolated_settings.parent) not in json.dumps(logged)
