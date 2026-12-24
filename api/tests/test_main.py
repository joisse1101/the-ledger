import asyncio
import json
import logging
import os

import pytest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from log_events import events, named

from app.core import instance, log_setup
from app.repositories.db import snapshot
from app import main as app_main
from app import deps, refresh
from app.domain.live_snapshot import LiveSnapshot
from app.infra.claude_cli import ClaudeCli


def test_no_cors_middleware_is_registered():
    # CORS is dropped entirely (not just shrunk): every legitimate caller reaches the
    # API through a same-origin proxy, so there is no allow-list to maintain.
    assert not any(m.cls is CORSMiddleware for m in app_main.app.user_middleware)


def _client():
    """A client the security middleware treats as the browser on this machine."""
    return TestClient(
        app_main.app,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger"},
    )


@pytest.fixture
def client(isolated_db):
    return _client()


def test_meta_has_refreshed_at_field(client):
    response = client.get("/api/meta")
    assert response.status_code == 200
    assert "refreshed_at" in response.json()


def test_meta_reports_the_snapshot_timestamp(client):
    stamp = snapshot.refresh()
    assert client.get("/api/meta").json()["refreshed_at"] == stamp.isoformat()


def test_meta_reports_is_local_for_a_local_request(client):
    assert client.get("/api/meta").json()["is_local"] is True


def test_refresh_endpoint_advances_refreshed_at(client):
    first = client.post("/api/refresh").json()["refreshed_at"]
    second = client.post("/api/refresh").json()["refreshed_at"]
    assert second > first
    assert client.get("/api/meta").json()["refreshed_at"] == second


def test_refresh_endpoint_drops_the_cached_repo_lookups(client, monkeypatch):
    from app.services import project_repo_service

    cleared = []
    monkeypatch.setattr(project_repo_service, "clear_cache", lambda: cleared.append(True))

    client.post("/api/refresh")

    assert cleared == [True]


def test_refresh_endpoint_drops_the_cached_init_statuses_next_to_the_repo_lookups(client, monkeypatch):
    from app.services import project_init_service, project_repo_service

    cleared = []
    monkeypatch.setattr(project_repo_service, "clear_cache", lambda: cleared.append("repo"))
    monkeypatch.setattr(project_init_service, "clear_cache", lambda: cleared.append("init"))

    client.post("/api/refresh")

    assert cleared == ["repo", "init"]


def test_concurrent_refreshes_run_one_after_the_other(monkeypatch):
    import threading
    import time
    from datetime import datetime

    active = 0
    max_active = 0
    guard = threading.Lock()

    def slow_refresh():
        nonlocal active, max_active
        with guard:
            active += 1
            max_active = max(max_active, active)
        time.sleep(0.05)
        with guard:
            active -= 1
        return datetime.now()

    monkeypatch.setattr(snapshot, "refresh", slow_refresh)
    threads = [threading.Thread(target=refresh.locked_refresh) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert max_active == 1


def test_refresh_loop_calls_refresh_again_after_each_interval(monkeypatch):
    import asyncio

    calls = []
    monkeypatch.setattr(refresh, "locked_refresh", lambda trigger: calls.append(trigger))

    async def run():
        task = asyncio.create_task(refresh.refresh_loop(0.01))
        await asyncio.sleep(0.15)
        task.cancel()

    asyncio.run(run())
    assert len(calls) >= 2
    assert set(calls) == {refresh.TIMER}


def test_refresh_loop_survives_a_failed_scan(monkeypatch):
    import asyncio

    calls = []

    def flaky(trigger):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("disk hiccup")

    monkeypatch.setattr(refresh, "locked_refresh", flaky)

    async def run():
        task = asyncio.create_task(refresh.refresh_loop(0.01))
        await asyncio.sleep(0.15)
        task.cancel()

    asyncio.run(run())
    assert len(calls) >= 2


# ------------------------------------------------ rescan events


def _rescans(logged):
    return [item for item in events(logged) if item[0] == "snapshot.rescan"]


def _run_loop_for(seconds, interval=0.01):
    import asyncio

    async def run():
        task = asyncio.create_task(refresh.refresh_loop(interval))
        await asyncio.sleep(seconds)
        task.cancel()
        await asyncio.sleep(0.05)  # a scan already running in its worker thread finishes and logs

    asyncio.run(run())


def test_a_manual_rescan_logs_one_event_with_its_trigger_and_duration(client, logged):
    client.post("/api/refresh")

    [(event, severity, attributes)] = _rescans(logged)
    assert (event, severity) == ("snapshot.rescan", "INFO")
    assert attributes["trigger"] == "manual"
    assert isinstance(attributes["duration_ms"], int) and attributes["duration_ms"] >= 0


def test_the_startup_rescan_logs_one_event_with_the_startup_trigger(isolated_db, monkeypatch, logged):
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)

    with _client():
        pass

    [(_, severity, attributes)] = _rescans(logged)
    assert severity == "INFO"
    assert attributes["trigger"] == "startup"
    assert isinstance(attributes["duration_ms"], int)


def test_each_timed_rescan_logs_one_event_with_the_timer_trigger(isolated_db, monkeypatch, logged):
    from datetime import datetime

    scans = []
    monkeypatch.setattr(snapshot, "refresh", lambda: scans.append(1) or datetime.now())

    _run_loop_for(0.15)

    rescans = _rescans(logged)
    assert len(scans) >= 2
    assert len(rescans) == len(scans)
    assert {attributes["trigger"] for _, _, attributes in rescans} == {"timer"}


def test_a_failing_timed_rescan_logs_an_error_with_its_traceback_and_the_timer_keeps_running(
    isolated_db, monkeypatch, logged
):
    from datetime import datetime

    scans = []

    def flaky():
        scans.append(1)
        if len(scans) == 1:
            raise RuntimeError("mock disk hiccup")
        return datetime.now()

    monkeypatch.setattr(snapshot, "refresh", flaky)

    _run_loop_for(0.15)

    [failure] = named(logged, "snapshot.refresh_failed")
    assert failure["severity_text"] == "ERROR"
    assert failure["attributes"]["error_type"] == "RuntimeError"
    assert "exception.stacktrace" in failure["attributes"]
    assert len(scans) >= 2
    assert len(_rescans(logged)) == len(scans) - 1  # the failed scan logs no rescan, every later one does


def test_lifespan_seeds_the_snapshot(isolated_db, monkeypatch):
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)
    with _client() as started:
        assert started.get("/api/meta").json()["refreshed_at"] is not None


def test_lifespan_starts_no_task_that_reaches_claude(isolated_db, monkeypatch):
    # Claude runs only when the user asks: nothing the backend starts on its own may call `claude`.
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)
    asked = []
    monkeypatch.setattr(ClaudeCli, "ask", lambda self, *a, **kw: asked.append(a) or pytest.fail("claude was asked"))
    monkeypatch.setattr(ClaudeCli, "__init__", lambda self, *a, **kw: pytest.fail("a ClaudeCli was built at startup"))
    started = []
    real_create_task = asyncio.create_task

    def spy(coro, **kwargs):
        started.append(coro.cr_frame.f_globals["__name__"] + "." + coro.__qualname__)
        return real_create_task(coro, **kwargs)

    monkeypatch.setattr(app_main.asyncio, "create_task", spy)

    with _client() as started_client:
        started_client.get("/api/meta")

    assert asked == []
    assert started == ["app.refresh.refresh_loop", "app.services.follow_up_service.pickup_loop"]


# ------------------------------------------------ logging


def _log_lines(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


@pytest.fixture
def backend_log(tmp_path, monkeypatch):
    """The path `backend.jsonl` gets in the test's log folder (the autouse fixture sets LEDGER_LOG_DIR)."""
    monkeypatch.delenv("LEDGER_LOG_LEVEL", raising=False)
    return tmp_path / "logs" / "backend.jsonl"


def test_lifespan_logs_one_app_start_line_in_the_test_log_folder(isolated_db, backend_log, monkeypatch):
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)

    with _client():
        pass

    started = [line for line in _log_lines(backend_log) if line["attributes"].get("event") == "app.start"]
    assert len(started) == 1
    line = started[0]
    assert line["severity_text"] == "INFO"
    attributes = line["attributes"]
    assert attributes["pid"] == os.getpid()
    assert attributes["role"] == instance.current().role
    assert attributes["level"] == "INFO"
    assert attributes["log_file"] == str(backend_log)
    assert ("version" in attributes) == (instance.current().version is not None)


def test_lifespan_leaves_one_pair_of_handlers_so_no_line_is_written_twice(isolated_db, backend_log, monkeypatch):
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)

    with _client():
        pass
    with _client():  # a second start in the same process replaces the handlers, it does not add to them
        pass

    ours = [h for h in logging.getLogger().handlers if getattr(h, log_setup._TAG, False)]
    assert len(ours) == 2
    started = [line for line in _log_lines(backend_log) if line["attributes"].get("event") == "app.start"]
    assert len(started) == 2  # one per start, never two for the same start


def _failing_client(*, raise_server_exceptions=False):
    """The real app plus a throwaway route that raises; the product gets no such route."""
    app = app_main.create_app(stable=False)

    @app.get("/api/test-only-boom")
    def boom() -> None:
        raise RuntimeError("mock failure")

    return TestClient(
        app,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        raise_server_exceptions=raise_server_exceptions,
        headers={"X-Requested-With": "ledger"},
    )


def test_an_unhandled_exception_returns_a_plain_500_with_the_id_of_its_error_line(isolated_db, backend_log):
    log_setup.configure("backend")

    response = _failing_client().get("/api/test-only-boom")

    assert response.status_code == 500
    assert response.text == "Internal Server Error"
    assert response.headers["content-type"].startswith("text/plain")
    request_id = response.headers["x-request-id"]
    lines = _log_lines(backend_log)
    failures = [line for line in lines if line["attributes"].get("event") == "request.exception"]
    assert len(failures) == 1
    assert failures[0]["severity_text"] == "ERROR"
    assert failures[0]["trace_id"] == request_id
    assert [line["trace_id"] for line in lines if line["attributes"].get("event") == "http.request"] == [request_id]


def test_an_unhandled_exception_writes_its_traceback_once(isolated_db, backend_log):
    log_setup.configure("backend")

    _failing_client().get("/api/test-only-boom")

    with_traceback = [line for line in _log_lines(backend_log) if "exception.stacktrace" in line["attributes"]]
    assert len(with_traceback) == 1


def test_an_unhandled_exception_still_reaches_the_server(isolated_db):
    # Starlette re-raises after the handler answers; the server (uvicorn) relies on it to close the connection.
    with pytest.raises(RuntimeError, match="mock failure"):
        _failing_client(raise_server_exceptions=True).get("/api/test-only-boom")


# ------------------------------------------------ the built page in a stable copy


@pytest.fixture
def dist(tmp_path):
    folder = tmp_path / "dist"
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text("<html>the page</html>", encoding="utf-8")
    (folder / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    return folder


def _page_client(stable, dist_dir, **kwargs):
    app = app_main.create_app(stable=stable, dist_dir=dist_dir)
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000), **kwargs)


def test_stable_serves_the_page_at_the_root(isolated_db, dist):
    response = _page_client(True, dist).get("/")
    assert response.status_code == 200
    assert "the page" in response.text


def test_stable_serves_a_built_file(isolated_db, dist):
    response = _page_client(True, dist).get("/assets/app.js")
    assert response.status_code == 200
    assert response.text == "console.log(1)"


def test_stable_returns_the_page_for_a_deep_link(isolated_db, dist):
    response = _page_client(True, dist).get("/sessions/abc123")
    assert response.status_code == 200
    assert "the page" in response.text


def test_stable_keeps_api_routes_working(isolated_db, dist):
    assert _page_client(True, dist).get("/api/meta").status_code == 200


@pytest.mark.parametrize("path", ["/api/nope", "/api/nope/deeper", "/api"])
def test_stable_never_serves_the_page_for_an_unknown_api_path(isolated_db, dist, path):
    response = _page_client(True, dist).get(path)
    assert response.status_code == 404
    assert "the page" not in response.text


def test_stable_without_a_built_page_serves_none(isolated_db, tmp_path):
    assert _page_client(True, tmp_path / "missing").get("/").status_code == 404


def test_dev_serves_no_page_even_with_a_build(isolated_db, dist):
    client = _page_client(False, dist)
    assert client.get("/").status_code == 404
    assert client.get("/sessions/abc123").status_code == 404
    assert client.get("/api/meta").status_code == 200
