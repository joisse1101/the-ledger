"""The `follow_up` links of session payloads. Sessions are mock transcripts under a throwaway Claude folder."""

import shutil

from app.repositories.db import connection, paths
from app.services import follow_up_service as service, session_links
from test_follow_up_service import CWD, _hand_over, world  # noqa: F401  (`world` is a fixture)


# ---- the links a session payload carries ----

NONE = {"waiting": None, "continued_in": None, "continues": None}


def _links(*session_ids):
    found = session_links.session_links(session_ids)
    return found[session_ids[0]] if len(session_ids) == 1 else found


def _to(follow_up_id, session_id, deleted=False):
    return {"id": follow_up_id, "session_id": session_id, "title": "build the parser", "deleted": deleted}


def test_a_session_with_a_waiting_handover_says_only_that(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")

    assert _links("mock-a", "mock-b") == {
        "mock-a": {**NONE, "waiting": {"id": follow_up_id, "title": "build the parser"}}, "mock-b": NONE}


def test_a_handover_continued_elsewhere_links_both_sessions_until_it_is_undone(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    action_id = service.link(follow_up_id, "mock-b")["action_id"]

    assert _links("mock-a", "mock-b") == {
        "mock-a": {**NONE, "continued_in": _to(follow_up_id, "mock-b")},
        "mock-b": {**NONE, "continues": _to(follow_up_id, "mock-a")},
    }
    assert _links("mock-b")["continues"] == _to(follow_up_id, "mock-a")  # asked on its own

    service.undo(follow_up_id, action_id)

    links = _links("mock-a", "mock-b")
    assert links["mock-a"]["waiting"]["id"] == follow_up_id and links["mock-a"]["continued_in"] is None
    assert links["mock-b"] == NONE


def test_a_reopen_ends_the_link_and_undoing_it_restores_it(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    service.link(follow_up_id, "mock-b")

    reopened = service.reopen(follow_up_id)["action_id"]

    links = _links("mock-a", "mock-b")
    assert links["mock-a"] == {**NONE, "waiting": {"id": follow_up_id, "title": "build the parser"}}
    assert links["mock-b"] == NONE

    service.undo(follow_up_id, reopened)

    links = _links("mock-a", "mock-b")
    assert links["mock-a"]["continued_in"] == _to(follow_up_id, "mock-b") and links["mock-a"]["waiting"] is None
    assert links["mock-b"]["continues"] == _to(follow_up_id, "mock-a")


def test_a_handover_continued_in_its_own_session_shows_neither_line(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")
    service.link(follow_up_id, "mock-a")

    assert _links("mock-a") == NONE


def test_a_chain_of_three_sessions_and_only_the_latest_handover_counting(world):
    world("mock-a", "mock-b", "mock-c")
    first = _hand_over("mock-a")
    service.link(first, "mock-b")
    second = _hand_over("mock-b", "handover-b.md")

    links = _links("mock-a", "mock-b")
    assert links["mock-b"] == {
        "waiting": {"id": second, "title": "build the parser"}, "continued_in": None,
        "continues": _to(first, "mock-a"),
    }

    service.link(second, "mock-c")

    assert _links("mock-a", "mock-b", "mock-c") == {
        "mock-a": {**NONE, "continued_in": _to(first, "mock-b")},
        "mock-b": {**NONE, "continued_in": _to(second, "mock-c"), "continues": _to(first, "mock-a")},
        "mock-c": {**NONE, "continues": _to(second, "mock-b")},
    }

    # A new handover of the first session replaces what its latest one says.
    third = _hand_over("mock-a", "handover-x-2.md")
    assert _links("mock-a") == {**NONE, "waiting": {"id": third, "title": "build the parser"}}


def test_a_linked_session_that_is_deleted_keeps_the_title_the_event_kept(world):
    world("mock-a")
    world("mock-b", text="carry on")
    follow_up_id = _hand_over("mock-a")
    service.link(follow_up_id, "mock-b")
    shutil.rmtree(paths.projects_dir() / paths.sanitize_project_path(CWD), ignore_errors=True)
    world("mock-a")

    assert _links("mock-a")["continued_in"] == {
        "id": follow_up_id, "session_id": "mock-b", "title": "carry on", "deleted": True}


def test_the_links_of_a_long_list_take_as_many_queries_as_of_one(world, monkeypatch):
    ids = [f"mock-{n}" for n in range(6)]
    world(*ids)
    for writer, taker in zip(ids[::2], ids[1::2]):
        service.link(_hand_over(writer), taker)
    opened = []
    connect = connection.connect_history

    def counted():
        opened.append(1)
        return connect()

    monkeypatch.setattr(connection, "connect_history", counted)
    _links("mock-0", "mock-1")
    for_two = len(opened)
    opened.clear()
    _links(*ids)

    assert len(opened) == for_two


def test_reading_the_links_records_nothing(world):
    world("mock-a", "mock-b")
    service.link(_hand_over("mock-a"), "mock-b")
    with connection.connect_history() as conn:
        before = list(conn.iterdump())

    _links("mock-a", "mock-b")

    with connection.connect_history() as conn:
        assert list(conn.iterdump()) == before
