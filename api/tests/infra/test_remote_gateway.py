"""Remote mode's lifecycle with a fake System: ordering, skipping, failures, cancellation, teardown."""

import json
import threading

import pytest
from log_events import events, named

from app.infra.remote_gateway import RemoteGateway


class FakeSystem:
    """Records every call. `docker_after` / `frontend_after` / `gateway_after` are how many polls
    each takes to come up (None = never); the clock advances one second per sleep."""

    def __init__(self, *, docker=True, installed=True, frontend=True, docker_after=0, frontend_after=0,
                 gateway_after=0, compose_up_ok=True):
        self.docker_running = docker
        self.installed = installed
        self.frontend_running = frontend
        self.docker_after, self.frontend_after, self.gateway_after = docker_after, frontend_after, gateway_after
        self.compose_up_ok = compose_up_ok
        self.gateway_running = False
        self.calls: list[str] = []
        self.now = 0.0
        self.on_sleep = None
        self.legacy_cleanups = 0
        self._polls = {"docker": 0, "frontend": 0, "gateway": 0}

    def _poll(self, name, running, after):
        if running:
            return True
        if after is None:
            return False
        self._polls[name] += 1
        return self._polls[name] > after

    def docker_installed(self):
        return self.installed

    def docker_ready(self):
        if self.docker_running:
            return True
        self.docker_running = self._poll("docker", False, self.docker_after if self.calls.count("start_docker") else None)
        return self.docker_running

    def start_docker_desktop(self):
        self.calls.append("start_docker")

    def frontend_up(self):
        if self.frontend_running:
            return True
        self.frontend_running = self._poll("frontend", False, self.frontend_after if self.calls.count("start_frontend") else None)
        return self.frontend_running

    def start_frontend(self):
        self.calls.append("start_frontend")
        return "frontend-handle"

    def stop_frontend(self, handle):
        self.calls.append(f"stop_frontend:{handle}")
        self.frontend_running = False

    def compose_up(self):
        self.calls.append("compose_up")
        return self.compose_up_ok

    def compose_down(self):
        self.calls.append("compose_down")
        self.gateway_running = False
        return True

    def gateway_container_exists(self):
        return self.gateway_running

    def gateway_up(self):
        if not self.compose_up_ok:
            return False
        self.gateway_running = self._poll("gateway", False, self.gateway_after)
        return self.gateway_running

    def stop_legacy_gateway(self):
        self.legacy_cleanups += 1

    def sleep(self, seconds):
        self.now += seconds
        if self.on_sleep:
            self.on_sleep()


class Hooks:
    def __init__(self):
        self.events: list[str] = []
        self.scheduled: list[tuple[float, object]] = []
        self.ready_lifetimes: list[float] = []

    def on_start(self):
        self.events.append("start")

    def on_ready(self, lifetime):
        self.events.append("ready")
        self.ready_lifetimes.append(lifetime)

    def on_off(self):
        self.events.append("off")

    def schedule(self, delay, work):
        self.scheduled.append((delay, work))
        return type("Handle", (), {"cancel": lambda self_: self.events.append("expiry-cancelled")})()


EIGHT_HOURS = 8 * 60 * 60.0


def _gateway(system, hooks=None, **kwargs):
    hooks = hooks or Hooks()
    kwargs.setdefault("lifetime_seconds", lambda: EIGHT_HOURS)
    gateway = RemoteGateway(
        system,
        on_start=hooks.on_start,
        on_ready=hooks.on_ready,
        on_off=hooks.on_off,
        clock=lambda: system.now,
        spawn=lambda work: work(),
        schedule=hooks.schedule,
        **kwargs,
    )
    return gateway, hooks


def test_starts_off():
    gateway, _ = _gateway(FakeSystem())
    assert gateway.status() == {"state": "off", "step": None, "reason": None}
    assert not gateway.is_ready()


def test_everything_already_running_goes_straight_to_ready():
    system = FakeSystem()
    gateway, hooks = _gateway(system)
    gateway.start()
    assert gateway.status()["state"] == "ready"
    assert gateway.is_ready()
    assert hooks.events == ["start", "ready"]
    assert system.calls == ["compose_up"]  # docker and the frontend were skipped


def test_the_expiry_is_scheduled_with_the_lifetime_that_on_ready_receives():
    two_hours = 2 * 60 * 60.0
    reads: list[float] = []

    def lifetime_seconds():
        reads.append(two_hours)
        return two_hours

    gateway, hooks = _gateway(FakeSystem(), lifetime_seconds=lifetime_seconds)
    gateway.start()

    assert [delay for delay, _ in hooks.scheduled] == [two_hours]
    assert hooks.ready_lifetimes == [two_hours]
    assert len(reads) == 1  # read once, so the timer and the shown countdown cannot disagree


def test_turning_on_from_nothing_starts_each_step_in_order():
    system = FakeSystem(docker=False, frontend=False, docker_after=2, frontend_after=1, gateway_after=1)
    gateway, _ = _gateway(system)
    gateway.start()
    assert gateway.status()["state"] == "ready"
    assert system.calls == ["start_docker", "start_frontend", "compose_up"]


def test_ready_arms_the_eight_hour_expiry():
    gateway, hooks = _gateway(FakeSystem())
    gateway.start()
    assert [delay for delay, _ in hooks.scheduled] == [8 * 60 * 60.0]


def test_expiry_turns_it_off_and_closes_the_gateway():
    system = FakeSystem()
    gateway, hooks = _gateway(system)
    gateway.start()
    _, expire = hooks.scheduled[0]
    expire()
    assert gateway.status()["state"] == "off"
    assert "compose_down" in system.calls
    assert "off" in hooks.events


def test_starting_while_ready_does_nothing():
    system = FakeSystem()
    gateway, hooks = _gateway(system)
    gateway.start()
    gateway.start()
    assert system.calls == ["compose_up"]
    assert hooks.events == ["start", "ready"]


def test_docker_not_installed_fails_with_the_reason():
    system = FakeSystem(docker=False, installed=False)
    gateway, hooks = _gateway(system)
    gateway.start()
    assert gateway.status() == {"state": "failed", "step": None, "reason": "Docker Desktop is not installed"}
    assert "ready" not in hooks.events
    assert "compose_up" not in system.calls


def test_docker_that_never_comes_up_times_out():
    system = FakeSystem(docker=False, docker_after=None)
    gateway, _ = _gateway(system, docker_timeout=5)
    gateway.start()
    assert gateway.status()["reason"] == "Docker did not start in time"
    assert system.now >= 5


def test_a_failure_stops_the_frontend_it_started():
    system = FakeSystem(frontend=False, frontend_after=0, compose_up_ok=False)
    gateway, _ = _gateway(system)
    gateway.start()
    assert gateway.status()["state"] == "failed"
    assert system.calls[-2:] == ["compose_down", "stop_frontend:frontend-handle"]


def test_a_gateway_that_never_answers_fails():
    system = FakeSystem(gateway_after=None)
    gateway, _ = _gateway(system, gateway_timeout=3)
    gateway.start()
    assert gateway.status() == {"state": "failed", "step": None, "reason": "The gateway did not answer in time"}


def test_a_failure_fades_back_to_off():
    system = FakeSystem(docker=False, installed=False)
    gateway, _ = _gateway(system)
    gateway.start()
    system.now += 31
    assert gateway.status()["state"] == "off"


def test_failed_can_be_started_again():
    system = FakeSystem(docker=False, installed=False)
    gateway, _ = _gateway(system)
    gateway.start()
    system.installed, system.docker_running = True, True
    gateway.start()
    assert gateway.status()["state"] == "ready"


def test_turning_off_closes_the_gateway_and_the_frontend_it_started():
    system = FakeSystem(frontend=False)
    gateway, hooks = _gateway(system)
    gateway.start()
    gateway.stop()
    assert gateway.status()["state"] == "off"
    assert system.calls[-2:] == ["compose_down", "stop_frontend:frontend-handle"]
    assert hooks.events[-2:] == ["off", "expiry-cancelled"]  # revoked before the expiry timer is cancelled


def test_turning_off_leaves_a_frontend_that_was_already_running():
    system = FakeSystem(frontend=True)
    gateway, _ = _gateway(system)
    gateway.start()
    gateway.stop()
    assert "compose_down" in system.calls
    assert not any(call.startswith("stop_frontend") for call in system.calls)
    assert system.frontend_running


def test_stop_is_idempotent():
    system = FakeSystem()
    gateway, hooks = _gateway(system)
    gateway.stop()
    gateway.stop()
    assert gateway.status()["state"] == "off"
    assert hooks.events == ["off", "off"]  # nothing started, so no "start"


def test_turning_off_while_starting_cancels_and_tears_down():
    system = FakeSystem(docker=False, docker_after=10)
    gateway, hooks = _gateway(system)
    system.on_sleep = gateway.stop  # the user turns it off during the first wait
    gateway.start()
    assert gateway.status()["state"] == "off"
    assert "compose_up" not in system.calls  # never went on to the later steps
    assert "ready" not in hooks.events
    assert "compose_down" in system.calls


def test_a_cancel_during_the_last_step_does_not_become_ready():
    system = FakeSystem(gateway_after=5)
    gateway, hooks = _gateway(system)
    system.on_sleep = gateway.stop
    gateway.start()
    assert gateway.status()["state"] == "off"
    assert "ready" not in hooks.events
    assert system.calls[-1] == "compose_down"


def test_unexpected_errors_become_a_failed_state_and_an_error_event(logged):
    class Boom(FakeSystem):
        def compose_up(self):
            raise OSError("pipe closed")

    gateway, _ = _gateway(Boom())
    gateway.start()
    status = gateway.status()
    assert status["state"] == "failed"
    assert "backend log" in status["reason"]

    [failed] = named(logged, "remote.failed")
    assert failed["severity_text"] == "ERROR"
    attributes = failed["attributes"]
    assert attributes["step"] == "gateway"
    assert attributes["error_type"] == "OSError"
    # the traceback is attached, and the exception's text is only in the exception fields
    event_fields = {key: value for key, value in attributes.items() if not key.startswith("exception.")}
    assert "pipe closed" not in json.dumps(event_fields)
    assert attributes["exception.type"] == "OSError"
    assert "Traceback" in attributes["exception.stacktrace"]


def test_an_expected_start_failure_logs_no_remote_failed_event(logged):
    gateway, _ = _gateway(FakeSystem(compose_up_ok=False))
    gateway.start()

    assert gateway.status()["state"] == "failed"
    assert named(logged, "remote.failed") == []


def test_a_gateway_that_does_not_close_logs_a_warning_event(logged):
    class Stuck(FakeSystem):
        def compose_down(self):
            self.calls.append("compose_down")
            return False

    gateway, _ = _gateway(Stuck())
    gateway.stop()

    assert events(logged) == [("remote.compose_down_failed", "WARNING", {})]


def test_a_gateway_that_closes_cleanly_logs_nothing(logged):
    gateway, _ = _gateway(FakeSystem())
    gateway.stop()

    assert logged == []


def test_leftover_gateway_is_stopped_at_startup():
    system = FakeSystem()
    system.gateway_running = True
    gateway, _ = _gateway(system)
    gateway.stop_leftovers()
    assert system.calls == ["compose_down"]


def test_startup_cleanup_also_asks_for_the_legacy_gateway_cleanup():
    system = FakeSystem()
    _gateway(system)[0].stop_leftovers()
    assert system.legacy_cleanups == 1


def test_nothing_to_stop_at_startup_when_docker_is_down_or_no_container():
    down = FakeSystem(docker=False)
    down.gateway_running = True
    _gateway(down)[0].stop_leftovers()
    assert down.calls == []  # never starts Docker just to clean up

    idle = FakeSystem()
    _gateway(idle)[0].stop_leftovers()
    assert idle.calls == []


def test_startup_cleanup_leaves_a_running_frontend_alone():
    system = FakeSystem(frontend=True)
    system.gateway_running = True
    _gateway(system)[0].stop_leftovers()
    assert system.frontend_running and not any(c.startswith("stop_frontend") for c in system.calls)


# ------------------------------------------------ the session token's hooks


def test_on_start_fires_once_per_turning_on():
    gateway, hooks = _gateway(FakeSystem())
    gateway.start()
    gateway.start()  # already ready: no second start
    assert hooks.events.count("start") == 1


def test_on_start_fires_before_the_gateway_comes_up():
    system = FakeSystem()
    gateway, hooks = _gateway(system)
    seen = []
    original = system.compose_up

    def compose_up():
        seen.append(list(hooks.events))
        return original()

    system.compose_up = compose_up
    gateway.start()
    assert seen == [["start"]]


def test_on_start_does_not_fire_while_starting():
    system = FakeSystem(docker=False, docker_after=10)
    gateway, hooks = _gateway(system)
    system.on_sleep = gateway.start  # a second request arrives during every wait
    gateway.start()
    assert hooks.events.count("start") == 1


def test_off_fires_on_a_manual_stop_the_expiry_and_a_failed_start():
    stopped, stopped_hooks = _gateway(FakeSystem())
    stopped.start()
    stopped.stop()
    assert stopped_hooks.events[-2:] == ["off", "expiry-cancelled"]

    expired_system = FakeSystem()
    expired, expired_hooks = _gateway(expired_system)
    expired.start()
    expired_hooks.scheduled[0][1]()
    assert expired_hooks.events.count("off") == 1

    failed, failed_hooks = _gateway(FakeSystem(docker=False, installed=False))
    failed.start()
    assert failed_hooks.events == ["start", "off"]


def test_a_start_after_a_stop_is_not_followed_by_a_stale_off():
    gateway, hooks = _gateway(FakeSystem())
    gateway.start()
    gateway.stop()
    gateway.start()
    assert hooks.events[-2:] == ["start", "ready"]


# ------------------------------------------------ a superseded run


def _once(action):
    """An `on_sleep` hook that runs `action` on the first sleep only."""
    fired = []

    def hook():
        if not fired:
            fired.append(True)
            action()

    return hook


def test_a_superseded_run_leaves_the_newer_runs_gateway_and_frontend_running():
    system = FakeSystem(frontend=False, frontend_after=1)
    gateway, hooks = _gateway(system)

    def restart():
        gateway.stop()
        gateway.start()  # runs to ready inside the old run's wait

    system.on_sleep = _once(restart)
    gateway.start()

    assert gateway.status()["state"] == "ready"
    assert system.gateway_running
    assert system.calls.count("stop_frontend:frontend-handle") == 1  # only the stop() took one down
    assert system.calls[-1] == "compose_up"  # the old run did not close the newer gateway afterwards


class StopDuringReady(Hooks):
    """Another thread turns Remote mode off while the ready callback is running."""

    gateway = None
    stopper = None

    def on_ready(self, lifetime):
        self.stopper = threading.Thread(target=self.gateway.stop)
        self.stopper.start()
        self.stopper.join(timeout=0.5)  # with the fix the stop waits for the lock and this times out
        super().on_ready(lifetime)


def test_a_stop_that_races_the_ready_callback_leaves_remote_mode_off():
    hooks = StopDuringReady()
    gateway, _ = _gateway(FakeSystem(), hooks)
    hooks.gateway = gateway

    gateway.start()
    hooks.stopper.join()

    assert gateway.status()["state"] == "off"
    assert hooks.events[-3:] == ["ready", "off", "expiry-cancelled"]  # off came after ready: the prompt gate is closed
