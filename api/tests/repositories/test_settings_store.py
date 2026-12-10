"""The settings file: round-trip, one key never erasing another, and falling back when it is missing or broken."""

import json

import pytest
from log_events import events

from app.repositories import settings_store


def test_missing_file_means_no_folders(isolated_settings):
    assert settings_store.load_worktree_folders() == ()


def test_round_trip(isolated_settings):
    settings_store.save_worktree_folders([".trees", "tools/wt"])
    assert settings_store.load_worktree_folders() == (".trees", "tools/wt")
    assert json.loads(isolated_settings.read_text(encoding="utf-8")) == {"worktree_folders": [".trees", "tools/wt"]}
    assert not isolated_settings.with_name("settings.json.tmp").exists()


def test_saving_again_replaces_the_list(isolated_settings):
    settings_store.save_worktree_folders([".trees"])
    settings_store.load_worktree_folders()
    settings_store.save_worktree_folders([])
    assert settings_store.load_worktree_folders() == ()


def test_corrupt_json_means_no_folders(isolated_settings):
    isolated_settings.write_text("{not json", encoding="utf-8")
    assert settings_store.load_worktree_folders() == ()


@pytest.mark.parametrize("content", ["{not json", json.dumps(["a"])])
def test_saving_over_an_unreadable_file_is_refused_and_keeps_the_file(isolated_settings, content):
    isolated_settings.write_text(content, encoding="utf-8")
    with pytest.raises(settings_store.SettingsUnreadable):
        settings_store.save_max_projects(3)
    assert isolated_settings.read_text(encoding="utf-8") == content


def test_wrong_shape_means_no_folders(isolated_settings):
    isolated_settings.write_text(json.dumps(["a"]), encoding="utf-8")
    assert settings_store.load_worktree_folders() == ()
    isolated_settings.write_text(json.dumps({"worktree_folders": "a"}), encoding="utf-8")
    assert settings_store.load_worktree_folders() == ()


def test_hand_edited_entries_are_normalised_and_bad_ones_skipped(isolated_settings):
    isolated_settings.write_text(
        json.dumps({"worktree_folders": ["tools\\wt\\", "../x", 3, ".trees", ".trees/"]}), encoding="utf-8"
    )
    assert settings_store.load_worktree_folders() == ("tools/wt", ".trees")


def test_default_path_is_under_api_ledger(monkeypatch):
    monkeypatch.delenv("LEDGER_SETTINGS_PATH")
    path = settings_store.settings_path()
    assert path.parts[-3:] == ("api", ".ledger", "settings.json")


def test_max_projects_defaults_to_five_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_max_projects() == 5


def test_max_projects_round_trip(isolated_settings):
    settings_store.save_max_projects(3)
    assert settings_store.load_max_projects() == 3


def test_saving_folders_keeps_max_projects_and_the_other_way_round(isolated_settings):
    settings_store.save_max_projects(3)
    settings_store.save_worktree_folders([".trees"])
    assert settings_store.load_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)

    settings_store.save_max_projects(7)
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_max_projects() == 7


def test_unknown_keys_survive_a_save(isolated_settings):
    isolated_settings.write_text(json.dumps({"future_key": {"a": 1}}), encoding="utf-8")
    settings_store.save_max_projects(3)
    assert json.loads(isolated_settings.read_text(encoding="utf-8")) == {
        "future_key": {"a": 1}, "widget_max_projects": 3
    }


@pytest.mark.parametrize("stored", [0, 11, 2.5, True, "3", None, [3]])
def test_an_invalid_stored_max_projects_reads_as_the_default(isolated_settings, stored):
    isolated_settings.write_text(json.dumps({"widget_max_projects": stored}), encoding="utf-8")
    assert settings_store.load_max_projects() == 5


def test_afk_minutes_defaults_to_thirty_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_afk_minutes() == 30


def test_afk_minutes_round_trip(isolated_settings):
    settings_store.save_afk_minutes(10)
    assert settings_store.load_afk_minutes() == 10


def test_afk_minutes_survive_a_restart(isolated_settings, monkeypatch):
    settings_store.save_afk_minutes(10)
    # A restart is a new process: nothing cached, only the file.
    monkeypatch.setattr(settings_store, "_cache", None)
    assert settings_store.load_afk_minutes() == 10


def test_saving_afk_minutes_keeps_folders_and_max_projects_and_the_other_way_round(isolated_settings):
    settings_store.save_afk_minutes(10)
    settings_store.save_max_projects(3)
    settings_store.save_worktree_folders([".trees"])
    assert settings_store.load_afk_minutes() == 10
    assert settings_store.load_max_projects() == 3

    settings_store.save_afk_minutes(60)
    assert settings_store.load_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_afk_minutes() == 60


@pytest.mark.parametrize("stored", [0, 241, 7.5, True, "30", None, [30]])
def test_an_invalid_stored_afk_minutes_reads_as_the_default(isolated_settings, stored):
    isolated_settings.write_text(json.dumps({"widget_afk_minutes": stored}), encoding="utf-8")
    assert settings_store.load_afk_minutes() == 30


def test_break_minutes_defaults_to_sixty_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_break_minutes() == 60


def test_break_minutes_round_trip(isolated_settings):
    settings_store.save_break_minutes(45)
    assert settings_store.load_break_minutes() == 45


def test_break_minutes_survive_a_restart(isolated_settings, monkeypatch):
    settings_store.save_break_minutes(45)
    monkeypatch.setattr(settings_store, "_cache", None)
    assert settings_store.load_break_minutes() == 45


def test_saving_break_minutes_keeps_the_other_settings_and_the_other_way_round(isolated_settings):
    settings_store.save_break_minutes(45)
    settings_store.save_afk_minutes(10)
    settings_store.save_max_projects(3)
    settings_store.save_worktree_folders([".trees"])
    assert settings_store.load_break_minutes() == 45

    settings_store.save_break_minutes(90)
    assert settings_store.load_afk_minutes() == 10
    assert settings_store.load_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_break_minutes() == 90


@pytest.mark.parametrize("stored", [0, 241, 7.5, True, "60", None, [60]])
def test_an_invalid_stored_break_minutes_reads_as_the_default(isolated_settings, stored):
    isolated_settings.write_text(json.dumps({"widget_break_minutes": stored}), encoding="utf-8")
    assert settings_store.load_break_minutes() == 60


def test_remote_hours_default_to_eight_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_remote_hours() == 8


def test_remote_hours_round_trip(isolated_settings):
    settings_store.save_remote_hours(12)
    assert settings_store.load_remote_hours() == 12


def test_remote_hours_survive_a_restart(isolated_settings, monkeypatch):
    settings_store.save_remote_hours(12)
    monkeypatch.setattr(settings_store, "_cache", None)
    assert settings_store.load_remote_hours() == 12


def test_saving_remote_hours_keeps_the_other_settings_and_the_other_way_round(isolated_settings):
    settings_store.save_remote_hours(12)
    settings_store.save_break_minutes(45)
    settings_store.save_afk_minutes(10)
    settings_store.save_max_projects(3)
    settings_store.save_worktree_folders([".trees"])
    assert settings_store.load_remote_hours() == 12

    settings_store.save_remote_hours(2)
    assert settings_store.load_break_minutes() == 45
    assert settings_store.load_afk_minutes() == 10
    assert settings_store.load_max_projects() == 3
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_remote_hours() == 2


@pytest.mark.parametrize("stored", [0, 25, 1.5, True, "8", None, [8]])
def test_an_invalid_stored_remote_hours_reads_as_the_default_and_logs_a_warning(isolated_settings, logged, stored):
    isolated_settings.write_text(json.dumps({"remote_mode_hours": stored}), encoding="utf-8")
    assert settings_store.load_remote_hours() == 8
    assert events(logged) == [
        ("settings.value_skipped", "WARNING", {"setting": "remote_mode_hours", "result": "invalid"})
    ]


@pytest.mark.parametrize(
    ("setting", "stored", "load"),
    [
        ("widget_max_projects", 987654, settings_store.load_max_projects),
        ("widget_afk_minutes", 987654, settings_store.load_afk_minutes),
        ("widget_break_minutes", 987654, settings_store.load_break_minutes),
        ("remote_mode_hours", 987654, settings_store.load_remote_hours),
    ],
)
def test_a_skipped_number_is_logged_by_setting_and_reason_and_its_value_is_not(
    isolated_settings, logged, setting, stored, load
):
    isolated_settings.write_text(json.dumps({setting: stored}), encoding="utf-8")
    load()
    assert events(logged) == [("settings.value_skipped", "WARNING", {"setting": setting, "result": "invalid"})]
    assert "987654" not in json.dumps(logged)


def test_a_skipped_folder_entry_is_logged_without_the_entry_or_the_path(isolated_settings, logged):
    isolated_settings.write_text(
        json.dumps({"worktree_folders": ["../private-folder-name", 3, ".trees"]}), encoding="utf-8"
    )
    assert settings_store.load_worktree_folders() == (".trees",)
    assert events(logged) == [
        ("settings.value_skipped", "WARNING", {"setting": "worktree_folders", "result": "invalid_folder"})
    ] * 2
    dump = json.dumps(logged)
    assert "private-folder-name" not in dump
    assert str(isolated_settings.parent) not in dump


@pytest.mark.parametrize("content", ["{not json", json.dumps(["a"])])
def test_an_unreadable_file_is_logged_with_its_name_and_error_type_and_not_its_path(
    isolated_settings, logged, content
):
    isolated_settings.write_text(content, encoding="utf-8")
    settings_store.load_max_projects()
    assert events(logged) == [
        (
            "settings.unreadable",
            "WARNING",
            {"name": "settings.json", "error_type": "JSONDecodeError" if content == "{not json" else "SettingsUnreadable"},
        )
    ]
    assert str(isolated_settings.parent) not in json.dumps(logged)


def test_a_clean_read_logs_nothing(isolated_settings, logged):
    settings_store.save_max_projects(3)
    settings_store.load_max_projects()
    assert events(logged) == []

def test_scratch_folders_default_to_dot_scratch_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_scratch_folders() == (".scratch",)


def test_scratch_folders_default_to_dot_scratch_when_the_key_was_never_saved(isolated_settings):
    settings_store.save_max_projects(3)
    assert settings_store.load_scratch_folders() == (".scratch",)


def test_an_empty_saved_scratch_list_survives_a_reload(isolated_settings, monkeypatch):
    settings_store.save_scratch_folders([])
    monkeypatch.setattr(settings_store, "_cache", None)
    assert settings_store.load_scratch_folders() == ()


def test_scratch_folders_round_trip_and_keep_worktree_folders(isolated_settings):
    settings_store.save_worktree_folders([".trees"])
    settings_store.save_scratch_folders([".scratch", "tools/tmp"])
    assert settings_store.load_scratch_folders() == (".scratch", "tools/tmp")
    assert settings_store.load_worktree_folders() == (".trees",)


def test_hand_edited_scratch_entries_are_normalised_and_bad_ones_skipped(isolated_settings, logged):
    isolated_settings.write_text(
        json.dumps({"scratch_folders": ["tools\\scratch\\", "../x", 3, ".scratch", ".scratch/"]}), encoding="utf-8"
    )
    assert settings_store.load_scratch_folders() == ("tools/scratch", ".scratch")
    assert events(logged) == [
        ("settings.value_skipped", "WARNING", {"setting": "scratch_folders", "result": "invalid_folder"})
    ] * 2


def test_terminal_max_sessions_default_to_four_when_the_file_is_missing(isolated_settings):
    assert settings_store.load_terminal_max_sessions() == 4


def test_terminal_max_sessions_round_trip_and_survive_a_restart(isolated_settings, monkeypatch):
    settings_store.save_terminal_max_sessions(6)
    monkeypatch.setattr(settings_store, "_cache", None)
    assert settings_store.load_terminal_max_sessions() == 6


def test_saving_terminal_max_sessions_keeps_the_other_settings_and_the_other_way_round(isolated_settings):
    settings_store.save_terminal_max_sessions(6)
    settings_store.save_remote_hours(12)
    settings_store.save_break_minutes(45)
    settings_store.save_worktree_folders([".trees"])
    assert settings_store.load_terminal_max_sessions() == 6

    settings_store.save_terminal_max_sessions(2)
    assert settings_store.load_remote_hours() == 12
    assert settings_store.load_break_minutes() == 45
    assert settings_store.load_worktree_folders() == (".trees",)
    assert settings_store.load_terminal_max_sessions() == 2


@pytest.mark.parametrize("stored", [0, 11, 2.5, True, "4", None, [4]])
def test_an_invalid_stored_terminal_max_sessions_reads_as_the_default_and_logs_a_warning(
    isolated_settings, logged, stored
):
    isolated_settings.write_text(json.dumps({"terminal_max_sessions": stored}), encoding="utf-8")
    assert settings_store.load_terminal_max_sessions() == 4
    assert events(logged) == [
        ("settings.value_skipped", "WARNING", {"setting": "terminal_max_sessions", "result": "invalid"})
    ]
