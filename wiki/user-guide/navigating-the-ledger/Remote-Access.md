# Guide: Remote access

Open the dashboard on your phone or another computer on the same network, see live sessions, answer their prompts and move files.
[Remote mode](../../Glossary.md#remote-mode) is the switch that allows this. It is off by default.

## Before you begin

- Install Docker Desktop on the PC. Remote mode needs it.
- Start the Ledger. See [Getting started](../Getting-Started.md).
- Use a network you trust. The connection uses a self-signed certificate. See the note below.

## Turn on Remote mode

1. On the PC that runs the Ledger, open **Sessions** in the top bar.
2. Flip the **Remote mode** switch above the list.
3. Wait. The page shows progress such as "Starting Docker…", "Starting the web interface…" and "Starting the gateway…".
4. Read the hover text on the switch for the time left. Remote mode turns itself off after a set time.
5. If it fails, the reason is shown beside the switch.
6. Alternative: use the **Remote** button in the desktop widget, or start with `.\Start-Ledger.ps1 -Remote`.

Only the PC that runs the Ledger can flip the switch. Other devices see "Remote mode: on", "starting" or "off" as text.

## Sign in on another device

1. On the PC, click **QR code** next to the switch. It is usable only while Remote mode is on.
2. Read the window titled "Open on another device". It shows a QR code and the address below it.
3. On the other device, scan the code with the camera.
4. Accept the browser's one-time certificate warning. It is expected, because the [gateway](../../Glossary.md#gateway) makes its own certificate.
5. The dashboard loads. The sign-in code is an [access token](../../Glossary.md#access-token) in the link. The browser removes it from the address bar and remembers you.
6. Next time, open the plain address. You stay signed in until Remote mode is turned off.
7. Click **Close** on the PC to hide the code.

If a device says "This device isn't signed in", Remote mode was turned off and on again. Click **QR code** again and scan the new code.

## Choose the Tailscale or LAN address

Tailscale is a free service that links your own devices into a private network called a tailnet, so they can reach each other from anywhere. If the PC has a Tailscale address, the code uses it by default. A device must be on the same tailnet, with Tailscale running, to open that code. A Tailscale address starts inside the range 100.64.0.0/10 (for example 100.101.2.3) and stays the same unless the PC is removed from the tailnet and added again.

The window shows a **Tailscale** / **LAN** choice only when the PC has both kinds of address. LAN is the ordinary address on your home or office network. To use it, click **LAN** above the code. A phone on the same Wi-Fi that does not have Tailscale should pick **LAN**, because it cannot reach the Tailscale address.

The choice resets to Tailscale each time you open the window. The certificate warning below is the same for both addresses.

## What you can do from the other device

- See live sessions and answer their prompts. See [Live sessions](Live-Sessions.md).
- Browse the Overview, Manage Sessions and Manage Projects pages. A phone shows only Follow-ups of those two, from the row on Live.
- Read your follow-ups, their trails and handover notes. Nothing there can be changed from the other device. See [Follow-ups](Follow-Ups.md#on-another-device).
- Use **Files** to send and fetch files. See [Files](Files.md).

You cannot delete sessions, projects or files, change Remote mode, switch auto-approve, open Settings or see the sign-in code. Those work only on the PC.

To let Claude Code on the other device read your sessions, use an MCP key instead of the sign-in code. See [MCP server](../additional-services/MCP-Server.md).

## Turn it off

1. Flip the **Remote mode** switch off on the PC.
2. Know that every device is signed out when it turns off.

## The certificate warning

The warning appears because the address is a local network address, which has no certificate from a public authority. The traffic is still encrypted, but the browser cannot confirm who it is talking to. Do this only on a network you trust.

## Checked and unchecked

- Checked: control names and messages above against `RemoteModeControl.tsx`, `RemoteQrDialog.tsx`, `ServerBanner.tsx` and `Nav.tsx`.
- Checked: the sign-in, token and local-only behaviour against `openspec/specs/network-access/spec.md` and `openspec/specs/remote-session-control/spec.md`.
- Unchecked: the first-time Windows firewall prompt for Docker. [Gateway](../../contributing/services/Gateway.md) says to allow it on Private networks, and it was not seen here.
- Unchecked: scanning with a real phone.

## More detail

- [Gateway](../../contributing/services/Gateway.md) explains the container, the certificate and the ports.
- [Security](../../contributing/backend/Security.md) explains how the token is checked.
- `openspec/specs/network-access/spec.md` and `openspec/specs/remote-session-control/spec.md` hold the requirements, including how long Remote mode lasts.
