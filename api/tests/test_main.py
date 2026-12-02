import pytest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

from app.repositories.db import snapshot
from app import main as app_main
from app import deps, refresh
from app.domain.live_snapshot import LiveSnapshot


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
    monkeypatch.setattr(refresh, "locked_refresh", lambda: calls.append(1))

    async def run():
        task = asyncio.create_task(refresh.refresh_loop(0.01))
        await asyncio.sleep(0.15)
        task.cancel()

    asyncio.run(run())
    assert len(calls) >= 2


def test_refresh_loop_survives_a_failed_scan(monkeypatch):
    import asyncio

    calls = []

    def flaky():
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


def test_lifespan_seeds_the_snapshot(isolated_db, monkeypatch):
    monkeypatch.setattr(snapshot, "_started", False)
    monkeypatch.setattr(snapshot.atexit, "register", lambda *a: None)
    with _client() as started:
        assert started.get("/api/meta").json()["refreshed_at"] is not None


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
