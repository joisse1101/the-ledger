"""The gateway's terminal block keeps WebSocket and forwarding headers (reads the template only)."""

import re
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parents[2] / "gateway" / "nginx.conf.template"
TERMINAL_LOCATION = "/api/terminals"


def _text() -> str:
    return TEMPLATE.read_text(encoding="utf-8")


def _block(name: str) -> str:
    match = re.search(r"location " + re.escape(name) + r" \{(.*?)\n    \}", _text(), re.S)
    assert match, f"no location {name} block"
    return match.group(1)


def test_terminal_block_upgrades_and_forwards():
    block = _block(TERMINAL_LOCATION)
    assert "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;" in block
    assert "proxy_set_header X-Real-IP $remote_addr;" in block
    assert "proxy_set_header Upgrade $http_upgrade;" in block
    assert "proxy_set_header Connection $connection_upgrade;" in block
    assert "proxy_http_version 1.1;" in block
    assert "proxy_read_timeout 3600s;" in block
    assert "proxy_buffering off;" in block


def test_connection_header_says_upgrade_only_for_a_websocket_request():
    match = re.search(r"map \$http_upgrade \$connection_upgrade \{(.*?)\}", _text(), re.S)
    assert match, "no map for $connection_upgrade"
    assert re.search(r"default\s+upgrade;", match.group(1))
    assert re.search(r"''\s+close;", match.group(1))


def test_terminal_location_has_no_trailing_slash_so_the_session_list_is_not_redirected():
    # With `location /api/terminals/`, Nginx answers GET /api/terminals with its own 301, which the
    # phone's fetch can't follow: the session list never loads through the gateway.
    assert "location /api/terminals/ " not in _text()
    assert f"location {TERMINAL_LOCATION} {{" in _text()


def test_terminal_block_keeps_the_port_in_host():
    block = _block(TERMINAL_LOCATION)
    assert "proxy_set_header Host $http_host;" in block
    assert "$host;" not in block


def test_terminal_block_is_ahead_of_api_block():
    text = _text()
    assert text.index(f"location {TERMINAL_LOCATION} ") < text.index("location /api/ {")
