"""ProjectInitLookup with a fake check and clock: what it resolves, caches and survives."""

from app.domain.project_init import UNKNOWN, InitCheck, ProjectInitStatus
from app.services.project_init_service import CACHE_TTL_SECONDS, FAILURE_TTL_SECONDS, ProjectInitLookup


class FakeCli:
    def __init__(self, answers=None, installed=True):
        self.answers = answers or {}  # (path, command) -> InitCheck
        self.installed = installed
        self.calls: list[tuple[str, str]] = []

    def available(self):
        return self.installed

    def check(self, path, command):
        self.calls.append((path, command))
        return self.answers.get((path, command), InitCheck("up-to-date"))


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def _lookup(cli, clock=None):
    return ProjectInitLookup(cli, clock=clock or Clock())


def test_a_project_gets_both_commands():
    cli = FakeCli({("/app", "opsx"): InitCheck("outdated"), ("/app", "docs"): InitCheck("not-applicable")})

    assert _lookup(cli).lookup_all(["/app"]) == [
        ProjectInitStatus(path="/app", opsx=InitCheck("outdated"), docs=InitCheck("not-applicable"))
    ]


def test_results_follow_the_order_of_the_paths():
    statuses = _lookup(FakeCli()).lookup_all(["/c", "/a", "/b"])

    assert [s.path for s in statuses] == ["/c", "/a", "/b"]


def test_no_paths_means_no_work():
    cli = FakeCli()

    assert _lookup(cli).lookup_all([]) == []
    assert cli.calls == []


def test_a_recent_lookup_is_served_from_the_cache():
    clock = Clock()
    cli = FakeCli()
    lookup = _lookup(cli, clock)
    lookup.lookup_all(["/app"])

    clock.now += CACHE_TTL_SECONDS - 1
    lookup.lookup_all(["/app"])

    assert cli.calls == [("/app", "opsx"), ("/app", "docs")]


def test_an_expired_lookup_is_run_again():
    clock = Clock()
    cli = FakeCli()
    lookup = _lookup(cli, clock)
    lookup.lookup_all(["/app"])

    clock.now += CACHE_TTL_SECONDS + 1
    lookup.lookup_all(["/app"])

    assert len(cli.calls) == 4


def test_an_entry_with_an_unknown_command_is_retried_sooner():
    clock = Clock()
    cli = FakeCli({("/app", "docs"): InitCheck(UNKNOWN)})
    lookup = _lookup(cli, clock)
    lookup.lookup_all(["/app"])

    clock.now += FAILURE_TTL_SECONDS - 1
    lookup.lookup_all(["/app"])
    assert len(cli.calls) == 2

    cli.answers[("/app", "docs")] = InitCheck("up-to-date")  # the toolkit was reinstalled
    clock.now += 2
    assert lookup.lookup_all(["/app"])[0].docs.status == "up-to-date"


def test_clearing_the_cache_runs_the_check_again_at_once():
    cli = FakeCli()
    lookup = _lookup(cli)
    lookup.lookup_all(["/app"])

    lookup.clear()
    lookup.lookup_all(["/app"])

    assert len(cli.calls) == 4


def test_a_missing_script_makes_every_project_unknown_and_starts_nothing():
    cli = FakeCli(installed=False)

    statuses = _lookup(cli).lookup_all(["/a", "/b"])

    assert [(s.path, s.opsx, s.docs) for s in statuses] == [
        ("/a", InitCheck(UNKNOWN), InitCheck(UNKNOWN)),
        ("/b", InitCheck(UNKNOWN), InitCheck(UNKNOWN)),
    ]
    assert cli.calls == []
