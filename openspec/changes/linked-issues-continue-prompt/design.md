# Design

## Context

See proposal.md for why. `continue_service.py` builds the prompt and the note file, and `handover_files.py` words them. Since `linked-issues-store` they take a list of links but still write "GitHub issue #n." per link, for a Fix later only.

- `continue_prompt` cuts its quotes until the prompt fits `PROMPT_CHARS` (560).
- `handover_prompt` is also used by `resume_prompt`, which a session card copies.
- A pickup is found by the marker `(Ledger follow-up FU-<n>)` or the file name anywhere in the first prompt, so where the list stands does not matter for it.

The look comes from the design files of GitHub issue #183: `followups-continue-default-desktop.dc.html` at 1440 px and `followups-continue-default-mobile.dc.html` at 390 x 844. They win over this text where layout, wording, states or interactions differ, and a difference is recorded here.

## Goals / Non-Goals

**Goals:** the drawn list in the prompt of every kind, and in the note file.

**Non-Goals:** the command for the same session, which has the conversation already, and the handover note itself.

## Decisions

### D1. The block

```
Linked issues:
- GitHub alice/ui-library #12: https://github.com/alice/ui-library/issues/12
- GitLab gitlab.example.com/bob/mock-api #7: https://gitlab.example.com/bob/mock-api/-/issues/7
```

One function in `handover_files.py` writes it from the provider, label and link of each issue. In a Fix later and a Bookmark it stands before the line with the file to read, and in a handover after the last line, as drawn. The sentence "GitHub issue #n." goes.

### D2. The limit leaves the list out

The quotes are cut against `PROMPT_CHARS` without counting the block, because a prompt that silently drops an issue would be wrong, and one that cuts the note to a few words because of the links would be useless. A follow-up has at most 50 issues, which bounds the length.

### D3. The note file

`_file_body` writes the same block in place of the line "GitHub issue: …".

### D4. The session card's prompt stays

`handover_prompt` gets the issues as an optional value that only `continue_service` passes. The prompt a session card copies stays as it is, because the issue asks for the Continue prompt, and the design files show no change on the card.

### D5. The dialog

`ContinueDialog` shows the prompt as text already. Long links must wrap inside its box at 390 px and 320 px, without sideways scrolling of the page.

## Risks / Trade-offs

- [A repo name is chosen by other people and ends up in a prompt] → the parser allows only letters, digits, `.`, `_`, `-` and `/`, so it cannot hold a sentence.
- [The link of an older note file is worded differently] → the file is written anew at the next Continue.
