"""What the server prints at startup: where to open it, and how to open it from a phone."""

from __future__ import annotations

import io
import ipaddress
import socket
import sys
from typing import Iterable, Optional


_TAILSCALE_RANGE = ipaddress.IPv4Network("100.64.0.0/10")


def usable_ipv4(candidates: Iterable[str]) -> list[str]:
    """The addresses another device could reach: valid IPv4 only, no loopback,
    link-local (169.254.x.x) or unspecified ones, duplicates dropped, order kept."""
    seen: list[str] = []
    for candidate in candidates:
        try:
            address = ipaddress.IPv4Address(candidate)
        except ValueError:
            continue
        if address.is_loopback or address.is_link_local or address.is_unspecified:
            continue
        if str(address) not in seen:
            seen.append(str(address))
    return seen


def discover_ipv4() -> list[str]:
    """This machine's usable IPv4 addresses, the one used for outbound traffic first."""
    candidates: list[str] = []
    try:
        # Connecting a UDP socket sends nothing; it only makes the OS pick the outbound
        # interface, which is the one a phone on the same Wi-Fi/LAN can reach.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("10.255.255.255", 1))
            candidates.append(probe.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            candidates.append(str(info[4][0]))
    except OSError:
        pass
    return usable_ipv4(candidates)


def address_kind(address: str) -> str:
    """`tailscale` for an address in 100.64.0.0/10 (the range Tailscale hands out), else `lan`."""
    if ipaddress.IPv4Address(address) in _TAILSCALE_RANGE:
        return "tailscale"
    return "lan"


def tailscale_first(addresses: Iterable[str]) -> list[str]:
    """The addresses with the Tailscale ones first; each group keeps its own order."""
    ordered = list(addresses)
    return [a for a in ordered if address_kind(a) == "tailscale"] + [
        a for a in ordered if address_kind(a) != "tailscale"
    ]


def render_qr(text: str) -> Optional[str]:
    """An ASCII QR code for `text`, or None if the qrcode package or the terminal can't do it."""
    try:
        import qrcode
    except ImportError:
        return None
    qr = qrcode.QRCode(border=2)
    qr.add_data(text)
    out = io.StringIO()
    qr.print_ascii(out=out, invert=True)  # inverted: dark modules are the terminal's dark background
    rendered = out.getvalue()
    try:
        rendered.encode(sys.stdout.encoding or "ascii")
    except (UnicodeEncodeError, LookupError):
        return None  # the block characters don't exist in this terminal's encoding
    return rendered


def render_qr_svg(text: str) -> Optional[str]:
    """A scalable QR code for `text` as SVG on an opaque white square with a 4-module quiet zone
    (so it scans on any background), or None if the qrcode package is missing."""
    try:
        import qrcode
    except ImportError:
        return None
    qr = qrcode.QRCode(border=0)
    qr.add_data(text)
    qr.make()
    border = 4
    matrix = qr.get_matrix()
    size = len(matrix) + 2 * border
    modules = "".join(
        f"M{x + border},{y + border}h1v1h-1z"
        for y, row in enumerate(matrix)
        for x, dark in enumerate(row)
        if dark
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
        'shape-rendering="crispEdges">'
        f'<rect width="{size}" height="{size}" fill="#fff"/>'
        f'<path d="{modules}" fill="#000"/></svg>'
    )


def build_banner(*, frontend_port: int, backend_port: int, stable: bool) -> str:
    """The startup text for the API process. It prints a link to the *frontend*
    rather than to itself: this process only ever serves `/api/*`, and only ever binds
    loopback — a device on the network reaches the app through the separate gateway
    (its own sign-in banner/QR is built elsewhere, from this module's discovery/QR
    helpers), not through anything printed here.

    It also prints the local MCP address and the `claude mcp add` command for it, named
    `ledger` for the stable copy and `ledger-dev` otherwise. The command carries no key."""
    mcp_name = "ledger" if stable else "ledger-dev"
    mcp_url = f"http://localhost:{backend_port}/api/mcp"
    return "\n".join(
        [
            "",
            f"The Ledger's frontend: http://localhost:{frontend_port}/",
            "The frontend runs as its own process - start it separately: cd web && npm run preview",
            f"The Ledger's MCP server: {mcp_url}",
            f"Connect Claude Code to it: claude mcp add --transport http {mcp_name} {mcp_url}",
            "",
        ]
    )
