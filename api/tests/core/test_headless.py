from pathlib import Path

from app.core import headless


def test_the_folder_is_under_the_data_folder(monkeypatch, tmp_path):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path))
    assert headless.headless_dir() == tmp_path / ".ledger" / "summariser"


def test_cwd_inside_the_folder_is_headless(monkeypatch, tmp_path):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path))
    folder = tmp_path / ".ledger" / "summariser"
    assert headless.is_headless_cwd(str(folder))
    assert headless.is_headless_cwd(str(folder / "sub"))


def test_other_cwds_are_not(monkeypatch, tmp_path):
    monkeypatch.setenv("LEDGER_DATA_DIR", str(tmp_path))
    assert not headless.is_headless_cwd("")
    assert not headless.is_headless_cwd(None)
    assert not headless.is_headless_cwd(str(tmp_path / ".ledger" / "summariser-other"))
    assert not headless.is_headless_cwd(str(tmp_path))
