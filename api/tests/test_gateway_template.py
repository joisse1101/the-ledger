"""The gateway template proxies the API and the page, with no terminal route (reads the template only)."""

import re
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parents[2] / "gateway" / "nginx.conf.template"


def _text() -> str:
    return TEMPLATE.read_text(encoding="utf-8")


def _block(name: str) -> str:
    match = re.search(r"location " + re.escape(name) + r" \{(.*?)\n    \}", _text(), re.S)
    assert match, f"no location {name} block"
    return match.group(1)


def test_api_and_page_blocks_forward_client_headers():
    for name in ("/api/", "/"):
        block = _block(name)
        assert "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;" in block
        assert "proxy_set_header X-Real-IP $remote_addr;" in block
        assert "proxy_set_header Host $host;" in block


def test_file_drop_block_streams_uploads():
    block = _block("/api/files")
    assert "client_max_body_size 0;" in block
    assert "proxy_request_buffering off;" in block


def test_template_has_no_terminal_route_or_websocket_upgrade():
    text = _text()
    assert "/api/terminals" not in text
    assert "$connection_upgrade" not in text
    assert "Upgrade" not in text
