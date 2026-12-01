# Design

## Context

The terminal view is `web/src/pages/TerminalViewPage.tsx`. It creates an xterm.js `Terminal`, sends
keystrokes as `{type: "input"}` frames, and sends a `{type: "resize"}` frame before each keystroke so the
device in use sets the session's size. On a narrow screen it shows an extra-keys row (Esc, Tab, Shift-Tab,
Ctrl-C, arrows). See proposal.md (Why) for the problems and [the spec delta](specs/browser-terminal/spec.md)
for the required behavior.

These facts were measured on a running session in a browser and shape the approach:

- Claude Code switches to the alternate screen and turns on mouse reporting in every mode, including
  any-motion and SGR encoding (the `\x1b[<…M` form). xterm.js's own scroll area is then exactly one
  screen tall, with no history.
- xterm.js turns one wheel event into one wheel code, whatever its size. Claude Code moves 3 lines per
  wheel code.
- A touch swipe in a phone-sized, touch-enabled browser sent no wheel codes and scrolled nothing.
- Page Up (`\x1b[5~`) scrolled Claude Code's conversation by about half a screen (15 of 36 rows), and
  Page Down (`\x1b[6~`) brought it back.
- xterm.js already sets `autocorrect`, `autocapitalize` and `spellcheck` off on its hidden input, and has
  its own touch handling that scrolls its history in the normal screen.

## Goals / Non-Goals

**Goals:**

- Keep the whole change in the frontend. The backend, the host and the frame format stay as they are.
- Leave the wide-screen view unchanged, apart from swipe scrolling on a touch-screen PC.

**Non-Goals:**

- Duplicate answers to Claude Code's terminal queries when two viewers are open (a follow-up).
- Showing typed letters before the session echoes them (local echo).
- Replacing xterm.js's own handling of phone keyboards.

## Decisions

### Swipes become synthetic wheel events on xterm.js's element

A touch handler on the terminal container tracks vertical finger travel. For each step of travel it
dispatches a `WheelEvent` on the xterm.js element at the touch point. xterm.js then does what it does for
a real wheel. With mouse reporting on, it sends Claude Code a wheel code in the right encoding. Otherwise
it scrolls its own history.

The step is one wheel code per three rows of travel (three times the row height in pixels). Claude Code
moves 3 lines per code, so the text follows the finger. Movement under a small threshold (about 10 px)
counts as a tap and dispatches nothing. While mouse reporting is off
(`term.modes.mouseTrackingMode === "none"`), the handler calls `term.scrollLines` with three lines per step
instead. A test against xterm.js 6 showed that, in that mode, neither its own touch handling nor a
synthetic wheel event scrolls its history, while `scrollLines` does. Past the threshold, the handler
cancels the browser's default touch scrolling in both modes. The terminal container also sets
`touch-action: none`, so the browser never takes the swipe as a page scroll.

Alternatives considered:

- **Writing the wheel codes ourselves through `term.input`.** This repeats xterm.js's encoding logic and
  has to track which encoding is on. It is kept only as the fallback if synthetic events are ignored
  (see Risks).
- **Calling `term.scrollLines` in every mode.** It only moves xterm.js's own history, which is empty in
  the alternate screen, so it serves only the mode without mouse reporting.
- **Turning off Claude Code's full-screen mode for portal sessions.** This depends on a Claude Code setting
  not confirmed to exist. ConPTY (Windows' pseudo-terminal layer) also redraws in ways that scramble
  history.

The step arithmetic (pixels moved to wheel steps, and the tap threshold) is a pure function in its own
module, `web/src/lib/touchScroll.ts`, so it can be tested without a DOM. The event wiring sits in a hook
the page calls.

### PgUp and PgDn join the extra-keys entries

They are added to the existing `EXTRA_KEYS` list as `\x1b[5~` and `\x1b[6~`, with accessible names
"Page Up" and "Page Down". This needs no new mechanism.

### The text box is a small form under the extra keys

On narrow screens only, a form holds a single-line `<input>` with `enterKeyHint="send"` and two buttons,
Send and Insert. Pressing Enter in the input is the same as Send:

- **Send** delivers the text, then Enter (`\r`) as a separate input frame. An empty box sends Enter alone.
- **Insert** delivers the text with no Enter. It does nothing when the box is empty.

The box empties after each send and keeps focus, so the phone keyboard stays up. Its controls are disabled
unless the connection is open, using the existing `connection` state.

The text and the Enter go as two frames because one chunk ending in `\r` can be read by Claude Code as a
pasted line break rather than a submit. Each send goes through the same path as keystrokes, which first
sends the resize frame, so a phone that types through the box still sets the size. The extra keys move to
that path too. They currently skip the resize, which is inconsistent.

A native `<input>` is used rather than a `<textarea>`. A single line is what a prompt needs, and Enter can
then mean Send without a modifier. Claude Code's own multi-line entry stays available by typing in the
terminal.

## Risks / Trade-offs

- [Risk] xterm.js may ignore synthetic (untrusted) wheel events. → The first task checks this against the
  running app. If they are ignored, the hook writes the SGR wheel code itself with `term.input`, using the
  cell under the finger.
- [Risk] Sending text then `\r` as two frames may still be merged into one chunk by the pty, so Claude Code
  treats it as a paste. → Verify against a real session. If the Enter is swallowed, send the `\r` after a
  short delay (about 50 ms).
- [Risk] A long text sent in one go may show in Claude Code as "[Pasted text]" instead of the text itself.
  → Accepted, because it is how a paste looks in a normal terminal too.
- [Trade-off] Phones lose a little height to the text box. → It sits under the extra-keys row, and the
  existing `--keyboard-inset` handling already keeps the bottom of the view above the phone keyboard.

## Migration Plan

None. The change is frontend-only and ships with the next start of the app. It is reverted by reverting
the commit.
