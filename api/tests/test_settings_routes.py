"""/api/settings: local only (even with a valid token), and an invalid folder is refused with its reason."""

import json

import pytest
from fastapi.testclient import TestClient
from log_events import events

from app import deps
from app import main as app_main

TOKEN = "s3cret-token-value_0123456789"


def _local():
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger"},
    )


def _phone():
    return TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000),
        headers={"Authorization": f"Bearer {TOKEN}", "X-Requested-With": "ledger"},
    )


@pytest.fixture
def api(isolated_db, write_config, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    write_config(isolated_db / "claude.json", {})


def test_local_read_needs_no_token(api):
    response = _local().get("/api/settings")
    assert response.status_code == 200
    assert response.json() == {
        "worktree_folders": [{"path": ".claude/worktrees", "built_in": True}],
        "scratch_folders": [{"path": ".scratch", "built_in": False}],
        "widget": {"max_projects": 5, "afk_minutes": 30, "break_minutes": 60},
        "remote": {"duration_hours": 8},
        "terminals": {"max_sessions": 4},
        "session_status": {"quiet_minutes": 30},
        "checkpoints": {"interval_hours": 1},
        "handover": {"after_minutes": 20},
    }


def test_local_save_needs_no_token(api, isolated_settings):
    response = _local().put("/api/settings", json={"worktree_folders": [".trees"]})
    assert response.status_code == 200
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}
    assert isolated_settings.exists()


def test_a_phone_with_the_token_is_refused_both_ways(api, isolated_settings):
    _local().put("/api/settings", json={"worktree_folders": [".trees"]})
    saved = isolated_settings.read_bytes()

    assert _phone().get("/api/settings").status_code == 403
    assert _phone().put("/api/settings", json={"worktree_folders": []}).status_code == 403
    assert _phone().put("/api/settings", json={"widget": {"max_projects": 2}}).status_code == 403
    assert _phone().put("/api/settings", json={"widget": {"afk_minutes": 5, "break_minutes": 60}}).status_code == 403
    assert _phone().put("/api/settings", json={"remote": {"duration_hours": 2}}).status_code == 403
    assert isolated_settings.read_bytes() == saved


def test_an_invalid_folder_returns_its_reason(api, isolated_settings):
    response = _local().put("/api/settings", json={"worktree_folders": ["../shared"]})
    assert response.status_code == 422
    assert "inside the repo" in response.json()["detail"]
    assert not isolated_settings.exists()


def test_the_widget_number_saves_on_its_own(api):
    response = _local().put("/api/settings", json={"widget": {"max_projects": 3}})
    assert response.status_code == 200
    assert response.json()["widget"] == {"max_projects": 3, "afk_minutes": 30, "break_minutes": 60}
    assert response.json()["worktree_folders"] == [{"path": ".claude/worktrees", "built_in": True}]


def test_folders_save_without_changing_the_widget_number(api):
    _local().put("/api/settings", json={"widget": {"max_projects": 3}})
    response = _local().put("/api/settings", json={"worktree_folders": [".trees"]})
    assert response.json()["widget"] == {"max_projects": 3, "afk_minutes": 30, "break_minutes": 60}
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_both_parts_save_together(api):
    response = _local().put(
        "/api/settings", json={"worktree_folders": [".trees"], "widget": {"max_projects": 7}}
    )
    assert response.json()["widget"] == {"max_projects": 7, "afk_minutes": 30, "break_minutes": 60}
    assert response.json()["worktree_folders"][1]["path"] == ".trees"


@pytest.mark.parametrize("value", [0, 11, 2.5, True, "3"])
def test_a_bad_widget_number_returns_its_reason_and_changes_nothing(api, isolated_settings, value):
    response = _local().put(
        "/api/settings", json={"worktree_folders": [".trees"], "widget": {"max_projects": value}}
    )
    assert response.status_code == 422
    assert "whole number" in response.json()["detail"]
    assert not isolated_settings.exists()


def test_afk_minutes_save_on_their_own_and_leave_the_other_parts(api):
    _local().put("/api/settings", json={"worktree_folders": [".trees"], "widget": {"max_projects": 3}})
    response = _local().put("/api/settings", json={"widget": {"afk_minutes": 10, "break_minutes": 60}})
    assert response.status_code == 200
    assert response.json()["widget"] == {"max_projects": 3, "afk_minutes": 10, "break_minutes": 60}
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_folders_and_max_projects_save_without_changing_the_afk_minutes(api):
    _local().put("/api/settings", json={"widget": {"afk_minutes": 10, "break_minutes": 60}})
    response = _local().put(
        "/api/settings", json={"worktree_folders": [".trees"], "widget": {"max_projects": 7}}
    )
    assert response.json()["widget"] == {"max_projects": 7, "afk_minutes": 10, "break_minutes": 60}


def test_afk_minutes_persist_across_a_fresh_read(api):
    _local().put("/api/settings", json={"widget": {"afk_minutes": 10, "break_minutes": 60}})
    assert _local().get("/api/settings").json()["widget"]["afk_minutes"] == 10


@pytest.mark.parametrize("value", [0, 241, 7.5, True, "30"])
def test_bad_afk_minutes_return_their_reason_and_change_nothing(api, isolated_settings, value):
    response = _local().put("/api/settings", json={"widget": {"afk_minutes": value}})
    assert response.status_code == 422
    assert "whole number" in response.json()["detail"]
    assert not isolated_settings.exists()


def test_break_minutes_default_to_sixty(api):
    assert _local().get("/api/settings").json()["widget"]["break_minutes"] == 60


def test_break_minutes_save_on_their_own_and_leave_the_other_parts(api):
    _local().put(
        "/api/settings",
        json={"worktree_folders": [".trees"], "widget": {"max_projects": 3, "afk_minutes": 10}},
    )
    response = _local().put("/api/settings", json={"widget": {"break_minutes": 45}})
    assert response.status_code == 200
    assert response.json()["widget"] == {"max_projects": 3, "afk_minutes": 10, "break_minutes": 45}
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_other_settings_save_without_changing_the_break_minutes(api):
    _local().put("/api/settings", json={"widget": {"break_minutes": 45}})
    response = _local().put(
        "/api/settings",
        json={"worktree_folders": [".trees"], "widget": {"max_projects": 7, "afk_minutes": 10}},
    )
    assert response.json()["widget"] == {"max_projects": 7, "afk_minutes": 10, "break_minutes": 45}


def test_break_minutes_persist_across_a_fresh_read(api):
    _local().put("/api/settings", json={"widget": {"break_minutes": 45}})
    assert _local().get("/api/settings").json()["widget"]["break_minutes"] == 45


@pytest.mark.parametrize("value", [0, 241, 7.5, True, "60"])
def test_bad_break_minutes_return_their_reason_and_change_nothing(api, isolated_settings, value):
    response = _local().put("/api/settings", json={"widget": {"break_minutes": value}})
    assert response.status_code == 422
    assert "whole number" in response.json()["detail"]
    assert not isolated_settings.exists()


def test_remote_duration_defaults_to_eight_hours(api):
    assert _local().get("/api/settings").json()["remote"] == {"duration_hours": 8}


def test_remote_duration_saves_on_its_own_and_returns_the_new_number(api):
    _local().put("/api/settings", json={"worktree_folders": [".trees"], "widget": {"max_projects": 3}})
    response = _local().put("/api/settings", json={"remote": {"duration_hours": 12}})
    assert response.status_code == 200
    assert response.json()["remote"] == {"duration_hours": 12}
    assert response.json()["widget"] == {"max_projects": 3, "afk_minutes": 30, "break_minutes": 60}
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_other_settings_save_without_changing_the_remote_duration(api):
    _local().put("/api/settings", json={"remote": {"duration_hours": 12}})
    response = _local().put("/api/settings", json={"widget": {"max_projects": 7}})
    assert response.json()["remote"] == {"duration_hours": 12}


def test_remote_duration_persists_across_a_fresh_read(api):
    _local().put("/api/settings", json={"remote": {"duration_hours": 12}})
    assert _local().get("/api/settings").json()["remote"]["duration_hours"] == 12


@pytest.mark.parametrize(("value", "reason"), [(0, "from 1 to 24"), (25, "from 1 to 24"), (1.5, "whole number"), (True, "whole number"), ("3", "whole number")])
def test_a_bad_remote_duration_returns_its_reason_and_changes_nothing(api, isolated_settings, value, reason):
    response = _local().put(
        "/api/settings", json={"worktree_folders": [".trees"], "remote": {"duration_hours": value}}
    )
    assert response.status_code == 422
    assert reason in response.json()["detail"]
    assert not isolated_settings.exists()


def test_an_empty_scratch_list_round_trips(api):
    response = _local().put("/api/settings", json={"scratch_folders": []})
    assert response.status_code == 200
    assert response.json()["scratch_folders"] == []
    assert _local().get("/api/settings").json()["scratch_folders"] == []


def test_scratch_folders_save_normalised_and_leave_the_worktree_folders(api):
    _local().put("/api/settings", json={"worktree_folders": [".trees"]})
    response = _local().put("/api/settings", json={"scratch_folders": ["tools\\scratch\\"]})
    assert response.json()["scratch_folders"] == [{"path": "tools/scratch", "built_in": False}]
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_a_scratch_folder_that_is_a_worktree_folder_returns_its_reason_and_changes_nothing(api, isolated_settings):
    _local().put("/api/settings", json={"worktree_folders": [".trees"]})
    response = _local().put("/api/settings", json={"scratch_folders": [".trees"]})
    assert response.status_code == 422
    assert "already a worktree folder" in response.json()["detail"]
    assert _local().get("/api/settings").json()["scratch_folders"] == [{"path": ".scratch", "built_in": False}]


def test_a_phone_with_the_token_cannot_save_scratch_folders(api):
    assert _phone().put("/api/settings", json={"scratch_folders": []}).status_code == 403


def test_terminal_max_sessions_default_to_four(api):
    assert _local().get("/api/settings").json()["terminals"] == {"max_sessions": 4}


def test_terminal_max_sessions_save_on_their_own_and_return_the_new_number(api):
    _local().put("/api/settings", json={"worktree_folders": [".trees"], "remote": {"duration_hours": 12}})
    response = _local().put("/api/settings", json={"terminals": {"max_sessions": 6}})
    assert response.status_code == 200
    assert response.json()["terminals"] == {"max_sessions": 6}
    assert response.json()["remote"] == {"duration_hours": 12}
    assert response.json()["worktree_folders"][1] == {"path": ".trees", "built_in": False}


def test_other_settings_save_without_changing_the_terminal_max_sessions(api):
    _local().put("/api/settings", json={"terminals": {"max_sessions": 6}})
    response = _local().put("/api/settings", json={"remote": {"duration_hours": 3}, "widget": {"max_projects": 7}})
    assert response.json()["terminals"] == {"max_sessions": 6}


def test_terminal_max_sessions_persist_across_a_fresh_read(api):
    _local().put("/api/settings", json={"terminals": {"max_sessions": 6}})
    assert _local().get("/api/settings").json()["terminals"]["max_sessions"] == 6


@pytest.mark.parametrize(
    ("value", "reason"),
    [(0, "from 1 to 10"), (11, "from 1 to 10"), (2.5, "whole number"), (True, "whole number"), ("text", "whole number")],
)
def test_a_bad_terminal_max_sessions_returns_its_reason_and_changes_nothing(api, isolated_settings, value, reason):
    response = _local().put(
        "/api/settings", json={"worktree_folders": [".trees"], "terminals": {"max_sessions": value}}
    )
    assert response.status_code == 422
    assert reason in response.json()["detail"]
    assert not isolated_settings.exists()


def test_a_phone_with_the_token_cannot_read_or_save_the_terminal_max_sessions(api, isolated_settings):
    _local().put("/api/settings", json={"terminals": {"max_sessions": 6}})
    saved = isolated_settings.read_bytes()

    assert _phone().get("/api/settings").status_code == 403
    assert _phone().put("/api/settings", json={"terminals": {"max_sessions": 2}}).status_code == 403
    assert isolated_settings.read_bytes() == saved


def test_a_save_logs_the_names_of_the_changed_settings_and_not_their_values(api, logged):
    response = _local().put(
        "/api/settings",
        json={"worktree_folders": ["distinct-folder-name"], "widget": {"max_projects": 9}, "remote": {"duration_hours": 19}},
    )
    assert response.status_code == 200
    saved = [entry for entry in events(logged) if entry[0] == "settings.save"]
    assert saved == [("settings.save", "INFO", {"changed": ["worktree_folders", "widget_max_projects", "remote_mode_hours"]})]
    attributes = json.dumps([line["attributes"] for line in logged])
    assert "distinct-folder-name" not in attributes
    assert not any(line["attributes"].get("duration_hours") == 19 for line in logged)
    assert '"remote_mode_hours": 19' not in attributes


def test_a_refused_save_logs_no_save_event(api, logged):
    response = _local().put("/api/settings", json={"worktree_folders": ["../shared"]})
    assert response.status_code == 422
    assert [entry for entry in events(logged) if entry[0] == "settings.save"] == []


def test_a_save_over_an_unreadable_file_logs_the_refusal_and_returns_500(api, isolated_settings, logged):
    isolated_settings.write_text("{not json", encoding="utf-8")
    response = _local().put("/api/settings", json={"widget": {"max_projects": 3}})
    assert response.status_code == 500
    assert ("settings.save_refused", "WARNING", {"error_type": "JSONDecodeError"}) in events(logged)
    assert [entry for entry in events(logged) if entry[0] == "settings.save"] == []


def test_quiet_minutes_save_and_reject(api, isolated_settings):
    ok = _local().put("/api/settings", json={"session_status": {"quiet_minutes": 45}})
    assert ok.status_code == 200 and ok.json()["session_status"] == {"quiet_minutes": 45}
    for bad in (0, 241, 7.5, True, "x"):
        response = _local().put("/api/settings", json={"session_status": {"quiet_minutes": bad}})
        assert response.status_code == 422
    assert _local().get("/api/settings").json()["session_status"] == {"quiet_minutes": 45}
    assert _phone().put("/api/settings", json={"session_status": {"quiet_minutes": 5}}).status_code == 403


def test_checkpoint_hours_save_and_reject(api, isolated_settings):
    ok = _local().put("/api/settings", json={"checkpoints": {"interval_hours": 2}})
    assert ok.status_code == 200 and ok.json()["checkpoints"] == {"interval_hours": 2}
    for bad in (0, 3, 1.5, True, "1"):
        response = _local().put("/api/settings", json={"checkpoints": {"interval_hours": bad}})
        assert response.status_code == 422
    assert _local().get("/api/settings").json()["checkpoints"] == {"interval_hours": 2}
    assert _phone().put("/api/settings", json={"checkpoints": {"interval_hours": 1}}).status_code == 403


def test_handover_minutes_save_and_reject(api, isolated_settings):
    ok = _local().put("/api/settings", json={"handover": {"after_minutes": 45}})
    assert ok.status_code == 200 and ok.json()["handover"] == {"after_minutes": 45}
    for bad in (0, 4, 241, 1.5, True, "20"):
        response = _local().put("/api/settings", json={"handover": {"after_minutes": bad}})
        assert response.status_code == 422
    assert _local().get("/api/settings").json()["handover"] == {"after_minutes": 45}
    assert _phone().put("/api/settings", json={"handover": {"after_minutes": 20}}).status_code == 403
