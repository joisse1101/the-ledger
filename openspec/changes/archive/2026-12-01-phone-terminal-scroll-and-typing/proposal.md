# Proposal

## Why

On a phone, a portal terminal can't be scrolled and typing breaks: backspaces get lost and words
overlap. Claude Code draws in the terminal's alternate screen (a full-screen mode with no scroll
history, like `vim`) and scrolls its own conversation only when it receives mouse-wheel codes. A finger
swipe never produces one. Phone keyboards type through word suggestions and send Backspace as a generic
key (keycode 229), which xterm.js (the library that draws the terminal) does not always read correctly.
Both were reproduced on a phone-sized browser. Mouse wheel, touchpad and typing all work on the PC.

## What Changes

- A vertical swipe on the terminal scrolls it on a touch screen. It scrolls Claude Code's conversation
  the way a mouse wheel does on the PC, and scrolls the terminal's own history when a program keeps one.
- The phone's extra-keys row gains PgUp and PgDn, which also scroll Claude Code's conversation.
- On a narrow screen, a text box under the terminal lets the user type with the phone's keyboard and
  send the text in one go, with or without Enter. The text box is the dependable way to type on a
  phone. Typing straight into the terminal still works.

Out of scope, for a follow-up: when two viewers have one session open, both answer Claude Code's
automatic terminal queries (for example "where is the cursor?"), so the session gets duplicate answers.
This was seen but not shown to garble input.

Considered and dropped: sending the size only when it changes, because the size sent before each
keystroke is what lets the device in use set the size; and turning off autocorrect on xterm.js's hidden
input, because xterm.js already does.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: adds a requirement that a portal terminal can be scrolled and typed into on a
  touch screen (swipe to scroll, PgUp and PgDn keys, and a text box for typing).

## Impact

- `web/src/pages/TerminalViewPage.tsx` and `TerminalView.module.css`: the swipe handling, the two new
  keys and the text box.
- `web/src/pages/TerminalViewPage.test.tsx`: tests for each.
- `wiki/contributing/frontend/Terminals-Page.md`: the Terminal view section.
- No backend, API or dependency change. The text box sends the same `input` frames as the keyboard.
