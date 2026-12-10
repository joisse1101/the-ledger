"""`python -m app`: parse the settings and serve the app with uvicorn."""

from __future__ import annotations

import os
from typing import Optional, Sequence

import uvicorn

from app import deps
from app.core import instance
from app.core.config import parse_settings
from app.infra import banner
from app.main import app
from app.services import settings_service


def main(argv: Optional[Sequence[str]] = None) -> None:
    settings = parse_settings(argv)

    deps.remote = deps.make_remote(
        settings.port, settings.frontend_port, settings_service.get_remote_mode_seconds
    )

    print(
        banner.build_banner(
            frontend_port=settings.frontend_port,
            backend_port=settings.port,
            stable=instance.is_stable(),
        ),
        flush=True,
    )

    # The session host posts permission requests back to this port (see terminal_host_client.default_backend_url).
    os.environ["LEDGER_PORT"] = str(settings.port)

    # No access log: it would write every ?token=... URL to the terminal. proxy_headers off:
    # the peer address must stay the real one, not whatever a header claims. log_config=None: uvicorn
    # installs no handlers of its own, so its lines reach the ones `configure("backend")` adds at startup
    # (see lifespan() in main.py, which also runs in the reload child).
    if settings.reload:
        # The reload subprocess builds its own Remote mode lifecycle (see lifespan()); the ports
        # reach it through the same env vars parse_settings reads.
        os.environ["LEDGER_FRONTEND_PORT"] = str(settings.frontend_port)
        # reload=True only takes effect when the app is passed as an import string - uvicorn
        # watches the cwd, and on each change spawns a fresh subprocess that imports "app.main:app"
        # itself (this process's own `app` object above is never reused).
        uvicorn.run(
            "app.main:app",
            host=settings.host,
            port=settings.port,
            reload=True,
            access_log=False,
            proxy_headers=False,
            log_config=None,
        )
    else:
        uvicorn.run(
            app,
            host=settings.host,
            port=settings.port,
            access_log=False,
            proxy_headers=False,
            log_config=None,
        )
