import json

from app.core import instance


def _manifest(root, **fields):
    (root / instance.MANIFEST_NAME).write_text(json.dumps(fields), encoding="utf-8")


def test_a_folder_with_a_manifest_is_stable_and_reports_its_version_and_commit(tmp_path):
    _manifest(tmp_path, version="1.2.0", commit="abc1234", builtAt="2026-01-01T00:00:00Z")
    assert instance.current(tmp_path) == instance.Instance("stable", "1.2.0", "abc1234")
    assert instance.is_stable(tmp_path)


def test_a_folder_without_a_manifest_is_dev_with_no_version(tmp_path):
    assert instance.current(tmp_path) == instance.Instance("dev", None, None)
    assert instance.role(tmp_path) == "dev"
    assert not instance.is_stable(tmp_path)


def test_an_unreadable_or_odd_manifest_is_still_stable_without_a_version(tmp_path):
    (tmp_path / instance.MANIFEST_NAME).write_text("{not json", encoding="utf-8")
    assert instance.current(tmp_path) == instance.Instance("stable", None, None)
    _manifest(tmp_path, version=3, commit="")
    assert instance.current(tmp_path) == instance.Instance("stable", None, None)


def test_this_checkout_is_dev():
    assert instance.current().role == "dev"


def test_stable_home_prefers_the_setting_then_local_app_data(tmp_path):
    assert instance.stable_home({"LEDGER_STABLE_HOME": str(tmp_path)}) == tmp_path
    assert instance.stable_home({"LOCALAPPDATA": str(tmp_path)}) == tmp_path / "Ledger"


def test_stable_is_installed_when_the_current_version_holds_a_manifest(tmp_path):
    env = {"LEDGER_STABLE_HOME": str(tmp_path)}
    assert not instance.stable_installed(env)
    current = tmp_path / "app" / "current"
    current.mkdir(parents=True)
    assert not instance.stable_installed(env)
    _manifest(current, version="1.0.0")
    assert instance.stable_installed(env)
