"""The gateway's terminal block keeps WebSocket and forwarding headers (reads the template only)."""

import re
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parents[2] / "gateway" / "nginx.conf.template"


def _block(name: str) -> str:
    text = TEMPLATE.read_text(encoding="utf-8")
    match = re.search(r"location " + re.escape(name) + r" \{(.*?)\n    \}", text, re.S)
    assert match, f"no location {name} block"
    return match.group(1)


def test_terminal_block_upgrades_and_forwards():
    block = _block("/api/terminals/")
    assert "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;" in block
    assert "proxy_set_header X-Real-IP $remote_addr;" in block
    assert "proxy_set_header Upgrade $http_upgrade;" in block
    assert 'proxy_set_header Connection "upgrade";' in block
    assert "proxy_http_version 1.1;" in block
    assert "proxy_read_timeout 3600s;" in block
    assert "proxy_buffering off;" in block


def test_terminal_block_keeps_the_port_in_host():
    block = _block("/api/terminals/")
    assert "proxy_set_header Host $http_host;" in block
    assert "$host;" not in block


def test_terminal_block_is_ahead_of_api_block():
    text = TEMPLATE.read_text(encoding="utf-8")
    assert text.index("location /api/terminals/") < text.index("location /api/ {")
