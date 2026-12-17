"""The terminal links the lineage hook recorded: reading the latest per session and picking the window host."""

import json

from app.repositories import session_terminals as terminals


def _line(session, chain, vscode_pid=0, cwd="/h/alpha"):
    return json.dumps({"session": session, "cwd": cwd, "chain": chain, "vscode_pid": vscode_pid})


def _p(pid, name, start="2026-01-01T10:00:00.000Z"):
    return {"pid": pid, "name": name, "start": start}


def test_the_latest_line_for_a_session_wins(tmp_path):
    file = tmp_path / "t.jsonl"
    file.write_text("\n".join([_line("mock-a", [_p(1, "Code.exe")]), _line("mock-b", []), _line("mock-a", [_p(2, "Code.exe")])]), encoding="utf-8")

    link = terminals.read_link("mock-a", file)

    assert link is not None and [p.pid for p in link.chain] == [2]


def test_malformed_lines_and_a_missing_file_give_no_link(tmp_path):
    file = tmp_path / "t.jsonl"
    file.write_text("not json\n[]\n" + json.dumps({"session": "mock-a", "chain": "bad"}) + "\n", encoding="utf-8")

    assert terminals.read_link("mock-a", file).chain == ()
    assert terminals.read_link("mock-x", file) is None
    assert terminals.read_link("mock-a", tmp_path / "missing.jsonl") is None


def test_the_window_host_is_the_topmost_vscode_process(tmp_path):
    chain = [_p(10, "pwsh.exe"), _p(11, "Code.exe"), _p(12, "Code.exe"), _p(13, "explorer.exe")]
    link = terminals.read_link("mock-a", _write(tmp_path, _line("mock-a", chain)))

    assert terminals.window_host(link).pid == 12


def test_the_recorded_vscode_pid_stands_in_when_no_chain_name_matches(tmp_path):
    chain = [_p(10, "pwsh.exe"), _p(77, "electron.exe")]
    link = terminals.read_link("mock-a", _write(tmp_path, _line("mock-a", chain, vscode_pid=77)))

    assert terminals.window_host(link).pid == 77


def test_a_chain_without_vscode_has_no_host(tmp_path):
    link = terminals.read_link("mock-a", _write(tmp_path, _line("mock-a", [_p(10, "WindowsTerminal.exe")])))

    assert terminals.window_host(link) is None


def _write(tmp_path, text):
    file = tmp_path / "t.jsonl"
    file.write_text(text + "\n", encoding="utf-8")
    return file
