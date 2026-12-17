"""Process-wide state the services share: the live registry, pending prompts, Remote mode and the token.

One module holds it so a service reads `deps.decisions` at call time and a test swaps it with
`monkeypatch.setattr(deps, "decisions", ...)`.
"""

from __future__ import annotations

import pathlib
from typing import Callable, Optional

from app.core import instance, security
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.domain.session_memory import SessionMemory
from app.domain.terminal_connections import ConnectionRegistry
from app.domain.terminal_tickets import TerminalTickets
from app.infra import file_drop, remote_system
from app.infra.remote_gateway import RemoteGateway
from app.infra.terminal_host_client import TerminalHostClient, pid_is_alive

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

# The one place the live registry is read from; see LiveSnapshot.
# Sessions seen live, kept for ten minutes after they end; every live refresh feeds it. Memory only.
session_memory = SessionMemory()
live = LiveSnapshot(
    on_refresh=session_memory.observe,
    is_running=pid_is_alive,
    read_handovers=True,
)

# In-memory pending tool-permission decisions relayed from live sessions; see pending_decisions.py.
decisions = PendingDecisions()

# Remote mode's lifecycle (container runtime, web interface, gateway); built by main() or, for the
# --reload subprocess, by lifespan(). None until then; see remote_gateway.py.
remote: Optional[RemoteGateway] = None
gateway_port: int = remote_system.DEFAULT_GATEWAY_PORT

# The current Remote mode session's token: made when Remote mode turns on, cleared when it turns
# off (see make_remote). While None, every request that isn't plain local is refused.
access_token: Optional[str] = None

# Single-use links for downloading drop-folder files; see file_drop.DownloadTickets.
download_tickets = file_drop.DownloadTickets()

# Device pairing, memory only: requests waiting for the PC, single-use challenges and the credentials a
# proof earns. The paired devices themselves are on disk; see device_service.
pair_requests = PairRequests()
challenges = Challenges()
device_credentials = DeviceCredentials()

# Portal terminals: the client for the session host process (tests replace it with a fake), the
# single-use WebSocket tickets and the open connections; see terminal_service.
terminal_host = TerminalHostClient()
terminal_tickets = TerminalTickets()
terminal_connections = ConnectionRegistry()


def make_remote(backend_port: int, frontend_port: int, lifetime_seconds: Callable[[], float]) -> RemoteGateway:
    """Remote mode's lifecycle for these ports. Starting makes this session's access token; reaching
    `ready` opens the prompt gate for other devices and starts its window, `lifetime_seconds()` long
    (the entry point passes the saved Remote mode duration, since deps cannot import services); turning off closes
    the gate again and discards the token."""
    global gateway_port
    stable = instance.is_stable(REPO_ROOT)
    gateway_port = remote_system.gateway_port(remote_system.config_root(REPO_ROOT, stable))
    system = remote_system.RealSystem(
        repo_root=REPO_ROOT,
        backend_port=backend_port,
        frontend_port=frontend_port,
        gateway_port=gateway_port,
        stable=stable,
    )
    return RemoteGateway(
        system,
        on_start=issue_token,
        on_ready=lambda lifetime: decisions.set_remote_mode(True, lifetime),
        on_off=end_remote_session,
        lifetime_seconds=lifetime_seconds,
    )


def issue_token() -> None:
    global access_token
    access_token = security.new_token()


def end_remote_session() -> None:
    global access_token
    access_token = None
    device_credentials.clear()
    decisions.set_remote_mode(False)
    # The portal sessions keep running; only the connections from other devices end.
    terminal_connections.close_remote()
