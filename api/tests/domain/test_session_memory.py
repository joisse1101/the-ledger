from datetime import datetime, timedelta, timezone

from app.domain.live_snapshot import LiveSnapshot
from app.domain.session_memory import SeenSession, SessionMemory
from tests.domain.test_live_snapshot import _session

START = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


class Clock:
    def __init__(self):
        self.now = START

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += timedelta(seconds=seconds)


def _seen(session_id="s1", folder="/x/proj", label="proj"):
    return SeenSession(session_id, folder, label, "2026-01-01T09:00:00")


def test_a_live_session_is_remembered_but_not_ended():
    memory = SessionMemory(clock=Clock())

    memory.observe([_seen()])

    assert memory.ended() == []


def test_a_session_seen_then_gone_is_ended_with_its_end_time_and_details():
    clock = Clock()
    memory = SessionMemory(clock=clock)
    memory.observe([_seen()])
    clock.advance(30)

    memory.observe([])

    (ended,) = memory.ended()
    assert (ended.session_id, ended.folder, ended.label) == ("s1", "/x/proj", "proj")
    assert ended.ended_at == START + timedelta(seconds=30)
    assert ended.last_seen == START


def test_an_ended_session_is_dropped_after_ten_minutes():
    clock = Clock()
    memory = SessionMemory(clock=clock)
    memory.observe([_seen()])
    memory.observe([])

    clock.advance(599)
    assert [s.session_id for s in memory.ended()] == ["s1"]
    clock.advance(1)
    assert memory.ended() == []


def test_the_end_time_stays_the_first_time_it_was_missed():
    clock = Clock()
    memory = SessionMemory(clock=clock)
    memory.observe([_seen()])
    memory.observe([])
    clock.advance(60)

    memory.observe([])

    assert memory.ended()[0].ended_at == START


def test_a_session_that_comes_back_is_live_again():
    memory = SessionMemory(clock=Clock())
    memory.observe([_seen()])
    memory.observe([])

    memory.observe([_seen()])

    assert memory.ended() == []


def test_a_new_memory_forgets_what_the_old_one_saw():
    old = SessionMemory(clock=Clock())
    old.observe([_seen()])
    old.observe([])

    assert SessionMemory(clock=Clock()).ended() == []


def test_a_session_never_seen_live_is_not_listed():
    memory = SessionMemory(clock=Clock())

    memory.observe([])

    assert memory.ended() == []


def test_the_newest_ended_comes_first():
    clock = Clock()
    memory = SessionMemory(clock=clock)
    memory.observe([_seen("a"), _seen("b")])
    memory.observe([_seen("b")])
    clock.advance(5)
    memory.observe([])

    assert [s.session_id for s in memory.ended()] == ["b", "a"]


def test_a_portal_link_survives_into_the_ended_entry():
    memory = SessionMemory(clock=Clock())
    memory.observe([_seen()])
    memory.note_terminal("s1", "portal-9")
    memory.observe([])

    assert memory.ended()[0].terminal_id == "portal-9"


def test_the_live_snapshot_feeds_the_memory_on_every_refresh():
    clock = Clock()
    memory = SessionMemory(clock=clock)
    sessions = [_session("s1", cwd="/x/proj")]
    snapshot = LiveSnapshot(
        load_sessions=lambda: list(sessions), live_context=lambda sid, cwd: None, git_branches=lambda ids: {},
        ttl=0, on_refresh=memory.observe,
    )
    snapshot.get()
    sessions.clear()
    snapshot.get()

    (ended,) = memory.ended()
    assert (ended.session_id, ended.folder, ended.label) == ("s1", "/x/proj", "proj")
