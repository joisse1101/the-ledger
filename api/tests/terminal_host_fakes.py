"""A fake pseudo-terminal and process killer for the terminal host tests. No real `claude` starts."""

from __future__ import annotations

import queue
from datetime import datetime, timedelta, timezone
from typing import Mapping, Optional, Sequence

_EOF = object()


class FakePty:
    def __init__(self, pid: int, argv: Sequence[str], cwd: str, env: Mapping[str, str], cols: int, rows: int) -> None:
        self.pid = pid
        self.argv = list(argv)
        self.cwd = cwd
        self.env = dict(env)
        self.size = (cols, rows)
        self.exitstatus: Optional[int] = None
        self.written: list[str] = []
        self.obeys_exit = False  # True: quits with code 0 on `/exit` then Enter, as Claude does
        self._output: queue.Queue = queue.Queue()
        self._alive = True

    def feed(self, text: str) -> None:
        self._output.put(text)

    def finish(self, code: int = 0) -> None:
        self._alive = False
        self.exitstatus = code
        self._output.put(_EOF)

    def read(self) -> str:
        item = self._output.get(timeout=5)
        if item is _EOF:
            raise EOFError("closed")
        return item

    def write(self, data: str) -> None:
        self.written.append(data)
        if self.obeys_exit and self.written[-2:] == ["/exit", chr(13)]:
            self.finish(0)

    def resize(self, cols: int, rows: int) -> None:
        self.size = (cols, rows)

    def isalive(self) -> bool:
        return self._alive


class FakeBackend:
    def __init__(self) -> None:
        self.spawned: list[FakePty] = []
        self.fail_with: Optional[Exception] = None
        self.obeys_exit = False

    def spawn(self, argv, cwd, env, cols, rows) -> FakePty:
        if self.fail_with is not None:
            raise self.fail_with
        pty = FakePty(1000 + len(self.spawned), argv, cwd, env, cols, rows)
        pty.obeys_exit = self.obeys_exit
        self.spawned.append(pty)
        return pty

    def finish_all(self) -> None:
        for pty in self.spawned:
            if pty.isalive():
                pty.finish(-1)


class FakeKiller:
    """Ends the fake terminal with the given pid, as a tree kill would."""

    def __init__(self, backend: FakeBackend) -> None:
        self._backend = backend
        self.killed: list[int] = []

    def kill(self, pid: int) -> None:
        self.killed.append(pid)
        for pty in self._backend.spawned:
            if pty.pid == pid:
                pty.finish(1)


class FakeClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs: float) -> None:
        self.now += timedelta(**kwargs)
