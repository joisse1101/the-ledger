"""The real System with a fake `run` / `popen`: the commands it issues, not Docker itself."""

import hashlib
import os
import socket
import subprocess
from pathlib import Path

import pytest
from log_events import events

from app.infra.remote_gateway import RemoteGateway, RemoteStartError
from app.infra.remote_system import RealSystem, config_root, gateway_port, project_name


class Recorder:
    def __init__(self, returncode=0, stdout="", raises=None):
        self.calls: list[tuple[object, dict]] = []
        self.returncode, self.stdout, self.raises = returncode, stdout, raises

    def run(self, command, **kwargs):
        self.calls.append((command, kwargs))
        if self.raises:
            raise self.raises
        return subprocess.CompletedProcess(command, self.returncode, stdout=self.stdout, stderr="")

    def popen(self, command, **kwargs):
        self.calls.append((command, kwargs))
        return type("Proc", (), {"pid": 4242})()


def _system(tmp_path, recorder=None, **kwargs):
    recorder = recorder or Recorder()
    kwargs.setdefault("environ", {"ProgramFiles": str(tmp_path / "pf")})
    system = RealSystem(
        repo_root=tmp_path,
        backend_port=8501,
        frontend_port=4173,
        gateway_port=8080,
        run=recorder.run,
        popen=recorder.popen,
        **kwargs,
    )
    return system, recorder


def _stable_system(tmp_path, recorder=None, **kwargs):
    """A stable copy whose home is tmp_path/home."""
    environ = {"ProgramFiles": str(tmp_path / "pf"), "LEDGER_STABLE_HOME": str(tmp_path / "home")}
    return _system(tmp_path, recorder, stable=True, environ=environ, **kwargs)


def _dev_project(root: Path) -> str:
    key = os.path.normcase(str(root.resolve())).encode("utf-8")
    return "ledger-dev-" + hashlib.sha1(key).hexdigest()[:8]


# ------------------------------------------------ gateway_port


def test_gateway_port_prefers_the_root_env_file(tmp_path):
    (tmp_path / ".env").write_text("BACKEND_PORT=1\nGATEWAY_PORT=9090\n", encoding="utf-8")
    assert gateway_port(tmp_path, {"GATEWAY_PORT": "7000"}) == 9090


def test_gateway_port_falls_back_to_the_environment_then_the_default(tmp_path):
    assert gateway_port(tmp_path, {"GATEWAY_PORT": "7000"}) == 7000
    assert gateway_port(tmp_path, {}) == 8503


def test_gateway_port_reads_the_env_file_of_the_config_root(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    (home / ".env").write_text("GATEWAY_PORT=9191\n", encoding="utf-8")
    (tmp_path / ".env").write_text("GATEWAY_PORT=9292\n", encoding="utf-8")
    environ = {"LEDGER_STABLE_HOME": str(home)}
    assert gateway_port(config_root(tmp_path, True, environ), {}) == 9191
    assert gateway_port(config_root(tmp_path, False, environ), {}) == 9292


# ------------------------------------------------ the compose project


def test_a_dev_copy_is_named_after_its_resolved_root(tmp_path):
    name = project_name(tmp_path, stable=False)
    assert name == _dev_project(tmp_path)
    assert name.startswith("ledger-dev-") and len(name) == len("ledger-dev-") + 8


def test_two_dev_roots_get_different_projects_and_one_root_always_the_same(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    assert project_name(tmp_path / "a", False) != project_name(tmp_path / "b", False)
    assert project_name(tmp_path / "a", False) == project_name(tmp_path / "a" / ".." / "a", False)


def test_the_stable_copy_uses_the_fixed_project(tmp_path):
    assert project_name(tmp_path, stable=True) == "ledger-stable"


# ------------------------------------------------ docker


def test_docker_ready_follows_docker_info(tmp_path):
    assert _system(tmp_path, Recorder(returncode=0))[0].docker_ready()
    assert not _system(tmp_path, Recorder(returncode=1))[0].docker_ready()


def test_docker_ready_is_false_when_docker_is_missing_or_hangs(tmp_path):
    assert not _system(tmp_path, Recorder(raises=FileNotFoundError()))[0].docker_ready()
    assert not _system(tmp_path, Recorder(raises=subprocess.TimeoutExpired("docker", 15)))[0].docker_ready()


def test_docker_not_installed_without_the_desktop_exe(tmp_path):
    assert not _system(tmp_path)[0].docker_installed()


def test_start_docker_desktop_launches_the_exe(tmp_path):
    system, recorder = _system(tmp_path)
    system.start_docker_desktop()
    assert recorder.calls[0][0][0].endswith("Docker Desktop.exe")


# ------------------------------------------------ compose


def test_compose_up_runs_in_the_gateway_dir_with_the_ports(tmp_path):
    system, recorder = _system(tmp_path)
    assert system.compose_up()
    command, kwargs = recorder.calls[0]
    assert command == ["docker", "compose", "-p", _dev_project(tmp_path), "up", "-d", "--build"]
    assert kwargs["cwd"] == tmp_path / "gateway"
    assert kwargs["env"]["GATEWAY_PORT"] == "8080"
    assert kwargs["env"]["BACKEND_PORT"] == "8501"
    assert kwargs["env"]["FRONTEND_PORT"] == "4173"


def test_compose_up_reports_failure(tmp_path):
    assert not _system(tmp_path, Recorder(returncode=1))[0].compose_up()


def test_compose_down_does_nothing_when_docker_is_not_running(tmp_path):
    system, recorder = _system(tmp_path, Recorder(returncode=1))  # `docker info` fails
    assert system.compose_down()
    assert [c[0][1] for c in recorder.calls] == ["info"]  # never reached `compose down`


def test_compose_down_runs_when_docker_is_up(tmp_path):
    system, recorder = _system(tmp_path)
    assert system.compose_down()
    assert recorder.calls[-1][0] == ["docker", "compose", "-p", _dev_project(tmp_path), "down"]


def _compose_calls(recorder):
    return [c[0] for c in recorder.calls if c[0][:2] == ["docker", "compose"]]


def test_every_compose_call_of_a_dev_copy_names_its_project(tmp_path):
    system, recorder = _system(tmp_path, Recorder(stdout="abc\n"))
    system.compose_up()
    system.gateway_container_exists()
    system.compose_down()
    compose = _compose_calls(recorder)
    assert len(compose) == 3
    assert all(c[2:4] == ["-p", _dev_project(tmp_path)] for c in compose)


def test_every_compose_call_of_the_stable_copy_names_ledger_stable(tmp_path):
    system, recorder = _stable_system(tmp_path, Recorder(stdout="abc\n"))
    system.compose_up()
    system.gateway_container_exists()
    system.compose_down()
    compose = _compose_calls(recorder)
    assert len(compose) == 3
    assert all(c[2:4] == ["-p", "ledger-stable"] for c in compose)


def test_a_dev_cleanup_never_names_the_stable_or_legacy_project(tmp_path):
    system, recorder = _system(tmp_path, Recorder(stdout="abc\n"))
    gateway = RemoteGateway(
        system, on_start=lambda: None, on_ready=lambda _: None, on_off=lambda: None, lifetime_seconds=lambda: 1.0
    )
    gateway.stop_leftovers()
    projects = {c[3] for c in _compose_calls(recorder)}
    assert projects == {_dev_project(tmp_path)}


def test_the_stable_cleanup_brings_down_the_legacy_project_once(tmp_path):
    system, recorder = _stable_system(tmp_path, Recorder(stdout="abc\n"))
    system.stop_legacy_gateway()
    assert [c[2:] for c in _compose_calls(recorder)] == [
        ["-p", "gateway", "ps", "-q"],
        ["-p", "gateway", "down"],
    ]
    assert (tmp_path / "home" / ".legacy-gateway-down").is_file()

    again, second = _stable_system(tmp_path, Recorder(stdout="abc\n"))
    again.stop_legacy_gateway()
    assert second.calls == []  # the marker is there: not even a docker call


def test_the_legacy_cleanup_is_marked_done_when_there_was_no_legacy_container(tmp_path):
    system, recorder = _stable_system(tmp_path, Recorder(stdout=""))
    system.stop_legacy_gateway()
    assert [c[2:] for c in _compose_calls(recorder)] == [["-p", "gateway", "ps", "-q"]]  # no down
    assert (tmp_path / "home" / ".legacy-gateway-down").is_file()


def test_the_legacy_cleanup_waits_when_docker_is_not_running(tmp_path):
    system, recorder = _stable_system(tmp_path, Recorder(returncode=1))
    system.stop_legacy_gateway()
    assert not (tmp_path / "home" / ".legacy-gateway-down").exists()
    assert _compose_calls(recorder) == []


def test_the_legacy_cleanup_is_not_marked_when_down_fails(tmp_path):
    system, _ = _stable_system(tmp_path)
    system._run = lambda command, **kw: subprocess.CompletedProcess(
        command, 1 if command[-1] == "down" else 0, stdout="abc\n", stderr=""
    )
    system.stop_legacy_gateway()
    assert not (tmp_path / "home" / ".legacy-gateway-down").exists()


def test_an_unwritable_marker_logs_a_warning_event_with_the_marker_name_only(tmp_path, logged):
    system, _ = _stable_system(tmp_path, Recorder(stdout=""))
    (tmp_path / "home").write_text("", encoding="utf-8")  # a file where the marker's folder should be

    system.stop_legacy_gateway()

    [(event, severity, attributes)] = events(logged)
    assert (event, severity) == ("remote.legacy_cleanup_unrecorded", "WARNING")
    assert attributes["name"] == ".legacy-gateway-down"  # the marker's name, not its path
    assert attributes["exception.type"] == "FileExistsError"
    assert "marker" not in attributes


def test_a_dev_copy_never_touches_the_legacy_project(tmp_path):
    system, recorder = _system(tmp_path)
    system.stop_legacy_gateway()
    assert recorder.calls == []


def test_container_exists_when_compose_ps_lists_one(tmp_path):
    assert _system(tmp_path, Recorder(stdout="abc123\n"))[0].gateway_container_exists()
    assert not _system(tmp_path, Recorder(stdout="\n"))[0].gateway_container_exists()


# ------------------------------------------------ the web interface


def test_start_frontend_builds_first_when_there_is_no_build(tmp_path):
    system, recorder = _system(tmp_path)
    handle = system.start_frontend()
    assert recorder.calls[0][0] == "npm run build"
    assert recorder.calls[1][0] == "npm run preview -- --port 4173"
    assert recorder.calls[1][1]["env"]["BACKEND_PORT"] == "8501"
    assert handle.pid == 4242


def _write_web(tmp_path, source_mtime, build_mtime):
    """A web/ folder whose source and dist/index.html have the given modification times."""
    web = tmp_path / "web"
    (web / "src").mkdir(parents=True)
    (web / "dist").mkdir()
    source, built = web / "src" / "main.tsx", web / "dist" / "index.html"
    source.write_text("x")
    built.write_text("x")
    os.utime(source, (source_mtime, source_mtime))
    os.utime(built, (build_mtime, build_mtime))


def test_start_frontend_skips_the_build_when_dist_is_current(tmp_path):
    _write_web(tmp_path, source_mtime=1_000, build_mtime=2_000)
    system, recorder = _system(tmp_path)
    system.start_frontend()
    assert [c[0] for c in recorder.calls] == ["npm run preview -- --port 4173"]


def test_start_frontend_rebuilds_when_the_source_is_newer_than_dist(tmp_path):
    _write_web(tmp_path, source_mtime=2_000, build_mtime=1_000)
    system, recorder = _system(tmp_path)
    system.start_frontend()
    assert [c[0] for c in recorder.calls] == ["npm run build", "npm run preview -- --port 4173"]


def test_start_frontend_fails_with_a_reason_when_the_build_fails(tmp_path):
    system, _ = _system(tmp_path, Recorder(returncode=1))
    with pytest.raises(RemoteStartError, match="Building the web interface failed"):
        system.start_frontend()


def test_stop_frontend_kills_the_whole_process_tree(tmp_path):
    system, recorder = _system(tmp_path)
    system.stop_frontend(type("Proc", (), {"pid": 4242})())
    assert recorder.calls[0][0] == ["taskkill", "/PID", "4242", "/T", "/F"]


# ------------------------------------------------ gateway probe


def test_gateway_up_uses_the_injected_probe(tmp_path):
    system, _ = _system(tmp_path, probe_gateway=lambda: True)
    assert system.gateway_up()


def test_the_real_probe_is_false_when_nothing_listens(tmp_path):
    system = RealSystem(repo_root=tmp_path, backend_port=1, frontend_port=1, gateway_port=1)
    assert not system.gateway_up()


# ------------------------------------------------ the stable frontend port


def test_the_stable_copy_treats_its_backend_port_as_the_frontend_port(tmp_path):
    system, recorder = _stable_system(tmp_path)
    system.compose_up()
    assert recorder.calls[0][1]["env"]["FRONTEND_PORT"] == "8501"


def test_stable_remote_mode_starts_no_frontend_process(tmp_path):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        recorder = Recorder()
        system = RealSystem(
            repo_root=tmp_path,
            backend_port=port,
            frontend_port=port + 1,  # a stale default must not matter in stable
            gateway_port=8080,
            run=recorder.run,
            popen=recorder.popen,
            probe_gateway=lambda: True,
            environ={"LEDGER_STABLE_HOME": str(tmp_path / "home")},
            stable=True,
        )
        gateway = RemoteGateway(
            system,
            on_start=lambda: None,
            on_ready=lambda _: None,
            on_off=lambda: None,
            lifetime_seconds=lambda: 60.0,
            spawn=lambda work: work(),
            schedule=lambda delay, work: type("Timer", (), {"cancel": lambda self: None})(),
        )
        gateway.start()
        assert gateway.status()["state"] == "ready"
    assert not any(isinstance(c[0], str) and c[0].startswith("npm") for c in recorder.calls)
    assert recorder.calls[-1][0][:4] == ["docker", "compose", "-p", "ledger-stable"]
