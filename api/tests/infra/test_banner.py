"""The startup banner: address discovery, the QR code and the text."""

import sys
import types

import pytest

from app.infra import banner

# ------------------------------------------------ address filter


def test_usable_ipv4_drops_loopback_link_local_unspecified_and_junk():
    candidates = [
        "127.0.0.1",
        "127.5.5.5",
        "169.254.10.2",
        "192.168.1.20",
        "0.0.0.0",
        "::1",
        "fe80::1",
        "not-an-ip",
        "",
        "10.0.0.5",
        "192.168.1.20",  # duplicate
        "172.16.0.9",
    ]
    assert banner.usable_ipv4(candidates) == ["192.168.1.20", "10.0.0.5", "172.16.0.9"]


def test_usable_ipv4_of_nothing_is_empty():
    assert banner.usable_ipv4([]) == []
    assert banner.usable_ipv4(["127.0.0.1", "169.254.1.1"]) == []


class _Probe:
    """Stands in for the UDP socket: it 'connects' and reports the outbound address."""

    def __init__(self, *args):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def connect(self, address):
        pass

    def getsockname(self):
        return ("192.168.1.20", 54321)


def test_discovery_puts_the_outbound_interface_first_and_filters_the_rest(monkeypatch):
    monkeypatch.setattr(banner.socket, "socket", _Probe)
    monkeypatch.setattr(banner.socket, "gethostname", lambda: "box")
    monkeypatch.setattr(
        banner.socket,
        "getaddrinfo",
        lambda *args: [
            (2, 1, 6, "", ("169.254.3.4", 0)),
            (2, 1, 6, "", ("10.0.0.5", 0)),
            (2, 1, 6, "", ("192.168.1.20", 0)),
            (2, 1, 6, "", ("127.0.0.1", 0)),
        ],
    )
    assert banner.discover_ipv4() == ["192.168.1.20", "10.0.0.5"]


def test_discovery_survives_a_machine_with_no_network(monkeypatch):
    def offline(*args, **kwargs):
        raise OSError("network is unreachable")

    monkeypatch.setattr(banner.socket, "socket", offline)
    monkeypatch.setattr(banner.socket, "gethostname", lambda: "box")
    monkeypatch.setattr(banner.socket, "getaddrinfo", offline)
    assert banner.discover_ipv4() == []


# ------------------------------------------------ address kind and order


@pytest.mark.parametrize("address", ["100.64.0.0", "100.100.1.2", "100.127.255.255"])
def test_address_kind_is_tailscale_inside_the_100_64_range(address):
    assert banner.address_kind(address) == "tailscale"


@pytest.mark.parametrize("address", ["100.63.255.255", "100.128.0.0", "192.168.1.20", "10.0.0.5"])
def test_address_kind_is_lan_outside_the_100_64_range(address):
    assert banner.address_kind(address) == "lan"


def test_tailscale_first_moves_the_tailscale_address_up_and_keeps_the_rest_in_order():
    assert banner.tailscale_first(["192.168.1.20", "10.0.0.5", "100.90.1.1"]) == [
        "100.90.1.1",
        "192.168.1.20",
        "10.0.0.5",
    ]


def test_tailscale_first_keeps_the_order_when_there_is_no_tailscale_address():
    assert banner.tailscale_first(["192.168.1.20", "10.0.0.5"]) == ["192.168.1.20", "10.0.0.5"]


def test_tailscale_first_keeps_several_tailscale_addresses_in_order():
    assert banner.tailscale_first(["10.0.0.5", "100.70.0.1", "100.80.0.1"]) == [
        "100.70.0.1",
        "100.80.0.1",
        "10.0.0.5",
    ]


# ------------------------------------------------ QR


def test_render_qr_is_a_block_of_lines(monkeypatch):
    monkeypatch.setattr(banner.sys, "stdout", types.SimpleNamespace(encoding="utf-8"))
    rendered = banner.render_qr("http://192.168.1.20:8501/?token=abc")
    lines = rendered.splitlines()
    assert len(lines) > 10
    assert len({len(line) for line in lines}) == 1  # rectangular
    assert any(char in rendered for char in "█▀▄")


def test_render_qr_steps_aside_when_the_terminal_cannot_show_it(monkeypatch):
    monkeypatch.setattr(banner.sys, "stdout", types.SimpleNamespace(encoding="ascii"))
    assert banner.render_qr("http://192.168.1.20:8501/") is None


# ------------------------------------------------ text


def test_local_only_banner_has_one_address_no_token_talk_and_the_preview_reminder():
    text = banner.build_banner(frontend_port=8502, backend_port=8501, stable=False)
    assert "http://localhost:8502/" in text
    assert "token" not in text.lower()
    assert "HTTP" not in text
    assert "npm run preview" in text and "--host" not in text


def test_banner_uses_the_given_frontend_port():
    text = banner.build_banner(frontend_port=9000, backend_port=8501, stable=True)
    assert "http://localhost:9000/" in text


def test_stable_banner_shows_the_mcp_address_and_a_ledger_command():
    text = banner.build_banner(frontend_port=8502, backend_port=8501, stable=True)
    assert "http://localhost:8501/api/mcp" in text
    assert "claude mcp add --transport http ledger http://localhost:8501/api/mcp" in text
    assert "ledger-dev" not in text


def test_dev_banner_shows_its_own_address_and_a_ledger_dev_command():
    text = banner.build_banner(frontend_port=8511, backend_port=8510, stable=False)
    assert "http://localhost:8510/api/mcp" in text
    assert "claude mcp add --transport http ledger-dev http://localhost:8510/api/mcp" in text


def test_banner_never_prints_a_key():
    for stable in (True, False):
        text = banner.build_banner(frontend_port=8502, backend_port=8501, stable=stable)
        assert "lk_" not in text
        assert "Bearer" not in text


def test_render_qr_svg_is_a_white_square_with_dark_modules():
    svg = banner.render_qr_svg("https://10.0.0.5:8080/?token=tok")
    assert svg.startswith("<svg") and svg.endswith("</svg>")
    assert 'fill="#fff"' in svg  # opaque background, so it scans on any widget transparency
    assert 'fill="#000"' in svg
    assert "token" not in svg  # the payload is encoded as modules, never written out
    # the 4-module quiet zone: no dark module starts inside the border
    first_module = int(svg.split('<path d="M')[1].split(",")[0])
    assert first_module >= 4


def test_render_qr_svg_steps_aside_without_the_qrcode_package(monkeypatch):
    monkeypatch.setitem(sys.modules, "qrcode", None)
    assert banner.render_qr_svg("anything") is None
