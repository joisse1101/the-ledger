"""hooks/ledgerScripts/Register-SessionLineage.ps1, run for real with mock stdin and environment.

The script is a SessionStart hook with two jobs: hand its session id to the commands the session runs
(an `export` line in CLAUDE_ENV_FILE) and, when it inherited a different session's id, record a link
line for the backend to read. The guarantee under both: whatever happens it prints NOTHING and exits 0,
so a session start is never changed or blocked. Each test runs the script as a subprocess, as Claude
Code does, with files under the test's temp folder only.

Windows PowerShell only, like every other file under hooks/.
"""

import json
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or shutil.which("powershell.exe") is None,
    reason="the lineage hook is a Windows PowerShell script",
)

SCRIPT = Path(__file__).resolve().parents[2] / "hooks" / "ledgerScripts" / "Register-SessionLineage.ps1"
OWN = "mock-session-b"
PARENT = "mock-session-a"
BASE_ENV = {"SYSTEMROOT", "PATH", "TEMP", "TMP"}  # what PowerShell needs to start


def _run(tmp_path: Path, payload, *, env: dict[str, str] | None = None, links: Path | None = None):
    """One run of the hook with a minimal mock environment; returns (stdout, exit code)."""
    stdin = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
    args = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT)]
    if links is not None:
        args += ["-LinksFile", str(links)]
    # No inherited Claude variables: only what the test names, plus what PowerShell itself needs.
    base = {name: value for name, value in os.environ.items() if name.upper() in BASE_ENV}
    result = subprocess.run(
        args, input=stdin, capture_output=True, env={**base, **(env or {})}, timeout=60, check=False, cwd=tmp_path,
    )
    return result.stdout.decode("utf-8"), result.returncode


def _lines(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


# ---------------------------------------------------------------- handing the id down


def test_top_level_session_exports_its_id_and_records_no_link(tmp_path):
    env_file, links = tmp_path / "env.sh", tmp_path / "session-links.jsonl"

    out, code = _run(tmp_path, {"session_id": PARENT}, env={"CLAUDE_ENV_FILE": str(env_file)}, links=links)

    assert (out, code) == ("", 0)
    assert env_file.read_text(encoding="utf-8") == f"export LEDGER_PARENT_SESSION={PARENT}\n"
    assert not links.exists()


def test_the_export_line_is_appended_beside_what_the_env_file_already_holds(tmp_path):
    env_file = tmp_path / "env.sh"
    env_file.write_text("export OTHER=1\n", encoding="utf-8")

    _run(tmp_path, {"session_id": PARENT}, env={"CLAUDE_ENV_FILE": str(env_file)})

    assert env_file.read_text(encoding="utf-8") == f"export OTHER=1\nexport LEDGER_PARENT_SESSION={PARENT}\n"


def test_without_an_env_file_variable_nothing_is_exported_but_the_link_is_still_recorded(tmp_path):
    links = tmp_path / "session-links.jsonl"

    out, code = _run(tmp_path, {"session_id": OWN}, env={"LEDGER_PARENT_SESSION": PARENT}, links=links)

    assert (out, code) == ("", 0)
    assert [(line["child"], line["parent"]) for line in _lines(links)] == [(OWN, PARENT)]


# ---------------------------------------------------------------- recording a link


def test_a_child_session_records_one_link_line_and_exports_its_own_id(tmp_path):
    env_file, links = tmp_path / "env.sh", tmp_path / "history" / "session-links.jsonl"

    out, code = _run(
        tmp_path, {"session_id": OWN},
        env={"CLAUDE_ENV_FILE": str(env_file), "LEDGER_PARENT_SESSION": PARENT}, links=links,
    )

    assert (out, code) == ("", 0)
    (link,) = _lines(links)  # the missing history folder was created
    assert (link["child"], link["parent"], link["source"]) == (OWN, PARENT, "hook")
    datetime.fromisoformat(link["at"].replace("Z", "+00:00"))  # an ISO timestamp
    # The next level down inherits this session's id, not its parent's.
    assert env_file.read_text(encoding="utf-8") == f"export LEDGER_PARENT_SESSION={OWN}\n"


def test_a_second_start_of_the_same_child_appends_another_line_for_the_reader_to_count_once(tmp_path):
    links = tmp_path / "session-links.jsonl"
    env = {"LEDGER_PARENT_SESSION": PARENT}

    _run(tmp_path, {"session_id": OWN}, env=env, links=links)
    _run(tmp_path, {"session_id": OWN}, env=env, links=links)

    assert [(line["child"], line["parent"]) for line in _lines(links)] == [(OWN, PARENT)] * 2


def test_an_inherited_own_id_records_no_link(tmp_path):
    # A resume or compact inside the session that already exported its own id.
    links = tmp_path / "session-links.jsonl"

    out, code = _run(tmp_path, {"session_id": OWN}, env={"LEDGER_PARENT_SESSION": OWN}, links=links)

    assert (out, code) == ("", 0)
    assert not links.exists()


@pytest.mark.parametrize("inherited", ["", "../../etc", "has space", "x" * 65])
def test_a_malformed_inherited_id_records_no_link(tmp_path, inherited):
    links = tmp_path / "session-links.jsonl"

    out, code = _run(tmp_path, {"session_id": OWN}, env={"LEDGER_PARENT_SESSION": inherited}, links=links)

    assert (out, code) == ("", 0)
    assert not links.exists()


# ---------------------------------------------------------------- silence: never alter a session start


def test_an_unwritable_env_file_is_silent_and_the_link_is_still_recorded(tmp_path):
    unwritable = tmp_path / "a-folder-not-a-file"
    unwritable.mkdir()
    links = tmp_path / "session-links.jsonl"

    out, code = _run(
        tmp_path, {"session_id": OWN},
        env={"CLAUDE_ENV_FILE": str(unwritable), "LEDGER_PARENT_SESSION": PARENT}, links=links,
    )

    assert (out, code) == ("", 0)
    assert [(line["child"], line["parent"]) for line in _lines(links)] == [(OWN, PARENT)]


def test_an_unwritable_links_file_is_silent_and_the_env_file_is_still_written(tmp_path):
    env_file = tmp_path / "env.sh"
    unwritable = tmp_path / "a-folder-not-a-file"
    unwritable.mkdir()

    out, code = _run(
        tmp_path, {"session_id": OWN},
        env={"CLAUDE_ENV_FILE": str(env_file), "LEDGER_PARENT_SESSION": PARENT}, links=unwritable,
    )

    assert (out, code) == ("", 0)
    assert env_file.read_text(encoding="utf-8") == f"export LEDGER_PARENT_SESSION={OWN}\n"


@pytest.mark.parametrize(
    "payload",
    [
        b"",
        b"not json",
        json.dumps({"cwd": "x"}).encode(),  # no session_id
        json.dumps({"session_id": "../../etc"}).encode(),  # not a well-formed id
        json.dumps({"session_id": ""}).encode(),
    ],
)
def test_a_bad_payload_is_silent_and_writes_nothing(tmp_path, payload):
    env_file, links = tmp_path / "env.sh", tmp_path / "session-links.jsonl"

    out, code = _run(
        tmp_path, payload, env={"CLAUDE_ENV_FILE": str(env_file), "LEDGER_PARENT_SESSION": PARENT}, links=links
    )

    assert (out, code) == ("", 0)
    assert not env_file.exists()
    assert not links.exists()


# ---------------------------------------------------------------- recording the terminal link


def _run_with_terminals(tmp_path: Path, payload, terminals: Path, *, start_pid: int | None = None):
    stdin = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
    args = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT), "-TerminalsFile", str(terminals)]
    if start_pid is not None:
        args += ["-StartPid", str(start_pid)]
    base = {name: value for name, value in os.environ.items() if name.upper() in BASE_ENV}
    result = subprocess.run(args, input=stdin, capture_output=True, env={**base, "VSCODE_PID": "4242"}, timeout=60, check=False, cwd=tmp_path)
    return result.stdout.decode("utf-8"), result.returncode


def test_a_terminal_link_line_holds_the_session_its_folder_and_a_process_chain(tmp_path):
    terminals = tmp_path / "history" / "session-terminals.jsonl"

    out, code = _run_with_terminals(tmp_path, {"session_id": OWN}, terminals)

    assert (out, code) == ("", 0)
    (line,) = _lines(terminals)
    assert line["session"] == OWN and line["vscode_pid"] == 4242
    assert Path(line["cwd"]).resolve() == tmp_path.resolve()
    assert line["chain"], "the hook always has at least one parent process"
    assert {"pid", "name", "start"} <= set(line["chain"][0])
    datetime.fromisoformat(line["chain"][0]["start"].replace("Z", "+00:00"))


def test_the_chain_starts_from_the_given_process_and_goes_up(tmp_path):
    terminals = tmp_path / "t.jsonl"
    _run_with_terminals(tmp_path, {"session_id": OWN}, terminals)
    own_parent = _lines(terminals)[0]["chain"][0]["pid"]
    terminals.unlink()

    _run_with_terminals(tmp_path, {"session_id": OWN}, terminals, start_pid=own_parent)

    chain = _lines(terminals)[0]["chain"]
    assert chain[0]["pid"] != own_parent
    assert len(chain) <= 12


def test_an_unknown_start_process_records_an_empty_chain_and_still_exits_quietly(tmp_path):
    terminals = tmp_path / "t.jsonl"

    out, code = _run_with_terminals(tmp_path, {"session_id": OWN}, terminals, start_pid=999999)

    assert (out, code) == ("", 0)
    assert _lines(terminals)[0]["chain"] == []


def test_an_unwritable_terminals_file_does_not_stop_the_lineage_link(tmp_path):
    blocker = tmp_path / "blocker"
    blocker.write_text("a file, not a folder", encoding="utf-8")
    links = tmp_path / "session-links.jsonl"
    args = [
        "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT),
        "-LinksFile", str(links), "-TerminalsFile", str(blocker / "t.jsonl"),
    ]
    base = {name: value for name, value in os.environ.items() if name.upper() in BASE_ENV}
    result = subprocess.run(
        args, input=json.dumps({"session_id": OWN}).encode(), capture_output=True,
        env={**base, "LEDGER_PARENT_SESSION": PARENT}, timeout=60, check=False, cwd=tmp_path,
    )

    assert (result.stdout, result.returncode) == (b"", 0)
    assert [(line["child"], line["parent"]) for line in _lines(links)] == [(OWN, PARENT)]


def test_without_a_terminals_file_nothing_is_recorded(tmp_path):
    _run(tmp_path, {"session_id": OWN})
    assert list(tmp_path.iterdir()) == []


def test_a_headless_run_of_the_ledger_records_nothing(tmp_path):
    env_file, links, terminals = tmp_path / "env.sh", tmp_path / "links.jsonl", tmp_path / "t.jsonl"
    args = [
        "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT),
        "-LinksFile", str(links), "-TerminalsFile", str(terminals),
    ]
    base = {name: value for name, value in os.environ.items() if name.upper() in BASE_ENV}
    result = subprocess.run(
        args, input=json.dumps({"session_id": OWN}).encode(), capture_output=True, timeout=60, check=False,
        env={**base, "LEDGER_HEADLESS": "1", "LEDGER_PARENT_SESSION": PARENT, "CLAUDE_ENV_FILE": str(env_file)},
        cwd=tmp_path,
    )

    assert (result.stdout, result.returncode) == (b"", 0)
    assert not env_file.exists() and not links.exists() and not terminals.exists()
