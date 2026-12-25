# Guide: MCP server

Let Claude Code ask the Ledger about your sessions, projects, costs and conversations, on this PC or from another device.
MCP (Model Context Protocol) is the standard way Claude Code connects to a tool server. The Ledger is one. It reads, with two exceptions that let a session add to its own record (see [What can be written](#what-can-be-written)). It cannot delete, change settings or answer a prompt.

## Before you begin

- Install [Claude Code](https://docs.claude.com/en/docs/claude-code) on the machine you will ask from.
- Start the Ledger on the PC. See [Getting started](../Getting-Started.md). The MCP server runs whenever the backend runs, with no extra step.
- For another device only: install Docker Desktop on the PC and read [Remote access](../navigating-the-ledger/Remote-Access.md). Another device also needs Remote mode on and an MCP key.

## Connect Claude Code on this PC

The PC needs no key. The backend prints the exact command when it starts.

1. Start the Ledger and read its startup text.
2. Find the two lines that start "The Ledger's MCP server:" and "Connect Claude Code to it:".
3. Copy the command on the second line and run it in any terminal on the PC.
4. For the installed (stable) copy it looks like this, and the port is whatever that copy printed:

   ```
   claude mcp add --transport http ledger http://localhost:8501/api/mcp
   ```

5. For a dev copy (a checkout or worktree) the name is `ledger-dev`, so the two copies can sit side by side:

   ```
   claude mcp add --transport http ledger-dev http://localhost:8510/api/mcp
   ```

6. Use the address from your own startup text, not the numbers above. Ports are chosen once and then saved.

Each copy answers only from its own data, so the stable copy and a dev copy can show different sessions.

## Check that it works

1. In Claude Code, type `/mcp`.
2. Find `ledger` (or `ledger-dev`) in the list. It should say connected.
3. Open it to see its tools: `list_projects`, `list_sessions`, `get_session`, `read_messages`, `get_overview`, `list_live_sessions`, `get_progress_report`, `get_follow_up_trace`, `log_checkpoint` and `save_handover`.
4. If it says failed, see [Troubleshooting](#troubleshooting).

## Connect Claude Code on another device

> **Not working yet.** The gateway's certificate names only `localhost` and `127.0.0.1`, so Claude Code on another device is expected to refuse the PC's network address even after you trust the certificate. A follow-up change, tracked in [issue #123](https://github.com/joisse1101/the-ledger/issues/123), will add the PC's addresses to the certificate. Until then, use the MCP server from the PC that runs the Ledger. The steps below are what will apply once that lands.

This needs three things: a key, Remote mode and a trusted certificate. The key opens only `/api/mcp`, and only while Remote mode is on.

1. On the PC, open **Settings** and find **MCP keys**. See [Settings](../navigating-the-ledger/Settings.md).
2. Type a name such as `laptop` in **Key name** and click **Create key**.
3. Leave the window open. It shows the key and the command once. Do not close it yet.
4. Turn on Remote mode on the PC. See [Remote access](../navigating-the-ledger/Remote-Access.md). If it was off when you made the key, the command shows a placeholder address, so make the key again after turning it on, or fix the address by hand.
5. Get the gateway's certificate onto the other device and tell Claude Code to trust it. See [Trust the certificate](#trust-the-certificate) below.
6. Click **Copy** beside the command, run it on the other device, then click **Done** on the PC.

The command has the form below. The address is the gateway's, with the port the Remote mode window shows (8503 unless changed). The dialog names the server `ledger` for the stable copy and `ledger-dev` for a dev copy, the same names the startup message uses.

```
claude mcp add --transport http ledger https://<PC address>:8503/api/mcp --header "Authorization: Bearer <key>"
```

### Trust the certificate

The gateway uses a self-signed certificate, so Claude Code on another device rejects it until you tell it to trust that certificate. Claude Code runs on Node.js, which reads extra trusted certificates from the file named in the `NODE_EXTRA_CA_CERTS` setting.

1. On the other device, save the gateway's certificate to a file. With OpenSSL installed, run this and copy everything from `-----BEGIN CERTIFICATE-----` to `-----END CERTIFICATE-----` into a file such as `gateway.crt`:

   ```
   openssl s_client -connect <PC address>:8503 -showcerts </dev/null
   ```

   Or open the gateway address in a browser, accept the warning, and export the certificate from the browser's certificate view.
2. Set `NODE_EXTRA_CA_CERTS` to that file's full path before you start Claude Code, in the same terminal.
3. In PowerShell:

   ```
   $env:NODE_EXTRA_CA_CERTS = "C:\path\gateway.crt"
   ```

4. In bash or zsh:

   ```
   export NODE_EXTRA_CA_CERTS=~/gateway.crt
   ```

5. Start Claude Code from that terminal, run the `claude mcp add` command, then check with `/mcp`.

Do this only on a network you trust. Trusting the file means trusting whoever holds that gateway's key. The certificate stays the same until the gateway image is rebuilt, and then you must save it again.

## What you can ask

You do not call the tools yourself. Ask in plain words and Claude Code picks the tool. Examples:

- "Which projects has Claude Code run in, and what did the last session in each cost?" uses `list_projects`.
- "Which sessions on branch feat/x in the-ledger cost the most this week?" uses `list_sessions`, filtered by project and branch and sorted by cost.
- "Find my sessions that mention the gateway certificate." uses `list_sessions` with a text search.
- "Show the details and context use of session 1234-abcd." uses `get_session`.
- "What did I ask in that session, and what did Claude answer?" uses `read_messages`. It returns what you typed and what Claude wrote, and leaves out tool calls, tool results and thinking.
- "Show that session again, including the tool calls and their results." uses `read_messages` with tool results turned on. Each call and result then appears in its place. A text, input or result longer than 20,000 characters is cut and marked as cut.
- "How much did I spend in the past month, grouped by branch?" uses `get_overview`.
- "Which sessions are running now, and is any waiting on me?" uses `list_live_sessions`.
- "Where did follow-up FU-3 go?" uses `get_follow_up_trace`. It returns the follow-up's status, its linked issues, the session that continues it and its steps, without the handover text or the issues' titles.

The tool `get_follow_up_trace` replaces `get_issue_trace`, and the old name no longer works. If you have a script, prompt or permission rule that calls `get_issue_trace`, change it to the new name and pass `number` instead of `issue_id`.

The answer's list `follow_up.issues` replaces the single link `issue_url`, because a follow-up can have several issues. If a script or prompt reads `issue_url`, change it to read `url` from each entry of the list.

## What can be written

Two tools add something to the Ledger. Both work only for a Claude Code session on this PC that is running now, and only for that session itself. A request from another device, even with a key, is refused. If a request names its session in the `X-Ledger-Session` header, it cannot write for another one.

- `log_checkpoint` adds a short note about the session's progress to its Timeline card.
- `save_handover` saves a handover file the session wrote in its project's memory folder, and makes a follow-up for it, or updates the one still Waiting. The file's name starts with `handover-` and ends with `.md`, and it holds at most 8,000 characters. No separate Claude run starts.

Long lists and long conversations come in pages of up to 200. Ask for "the next page" and Claude Code asks for the next offset.

## Revoke a key

1. On the PC, open **Settings** and find **MCP keys**.
2. Read each key's last used time to find the right one. A key never used says `never`.
3. Click **Revoke** beside it and confirm. The client using it is refused from its next request.
4. Other keys keep working.

To remove the server from Claude Code on a device, run `claude mcp remove ledger` there.

## Troubleshooting

### 401 Unauthorized

The message says "An MCP key is needed here, and Remote mode must be on." This is for a request from another device. Check these, in order:

1. Remote mode is on. A key stops working the moment Remote mode turns off, and starts again when it turns on. Keys survive both.
2. The key was not revoked. A revoked key never works again. Make a new one.
3. The command carries a key (starts with `lk_`) and not the sign-in token from the QR code. The access token does not open this address.
4. The key came from the same copy you are connecting to. Another copy's key is refused.

A request on the PC itself needs no key, so a 401 there means the command used a network address instead of `localhost`.

### A certificate error

Claude Code on another device reports something like "self-signed certificate", "unable to verify the first certificate" or "unable to get local issuer certificate". Follow [Trust the certificate](#trust-the-certificate), and check that `NODE_EXTRA_CA_CERTS` was set in the same terminal that started Claude Code and that the path is right.

If the error then says the certificate's name or address does not match, that is a separate limit. The gateway's certificate lists only `localhost` and `127.0.0.1` as its names, as [Gateway](../../contributing/services/Gateway.md) says. A client that checks the address it connected to against those names will refuse a LAN or Tailscale address even when the certificate is trusted. The Ledger has no setting that changes this. This is expected from how Node checks names, but it was not run against a live gateway, so treat it as unchecked.

### A 403 or "connection refused"

- A 403 with "browsers may not call this address" means the request carried an `Origin` header. Claude Code never sends one, so something other than Claude Code, such as a web page, made the call.
- "connection refused" or a timeout on the PC usually means the wrong copy's port. The stable copy and each dev copy listen on different ports. Run `claude mcp list`, compare the address with the one in that copy's startup text, and remove and add the server again with the right one.

## Checked and unchecked

- Checked: tool names, parameters and defaults against `api/app/mcp/tools.py`, the startup command and server names against `api/app/infra/banner.py`, the 401 message against `api/app/core/security.py`, and the dialog's command and notes against `web/src/components/McpKeyDialog.tsx`.
- Checked: the certificate's names against [Gateway](../../contributing/services/Gateway.md).
- Unchecked: no live Claude Code was connected, so what `/mcp` shows was not seen.
- Unchecked: the certificate steps (`openssl s_client`, a browser export, `NODE_EXTRA_CA_CERTS`) were not run against a live gateway, and neither was whether Node accepts a LAN address once the certificate is trusted.

## More detail

- [Settings](../navigating-the-ledger/Settings.md) covers making and revoking keys.
- [Remote access](../navigating-the-ledger/Remote-Access.md) covers Remote mode and the certificate warning in the browser.
- [MCP server (backend)](../../contributing/backend/MCP-Server.md) explains the tools and how keys are stored.
- [Security](../../contributing/backend/Security.md#the-mcp-endpoint) explains who may call the endpoint.
