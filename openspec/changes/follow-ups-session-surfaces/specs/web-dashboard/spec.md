# Spec Delta

## ADDED Requirements

### Requirement: Session actions sit in one menu
Each All sessions row and each Timeline card SHALL have a "…" button that opens a menu of the session's actions. A card SHALL also show its main action (Continue on a Handed over session, `Hand over…` on any other), Open session and Flag outside the menu. Opening the menu SHALL change nothing. Each item SHALL say what comes next, and an item that is off SHALL show its reason as text.

#### Scenario: Ended row
- **WHEN** the user opens the menu of an Ended row
- **THEN** it offers `Hand over…`, Open session, Flag and Copy resume command

#### Scenario: Working card
- **WHEN** the menu of a Working card opens
- **THEN** Copy resume command and Summarise are off, each with its reason as text

#### Scenario: Handed over row
- **WHEN** the menu of a Handed over row opens
- **THEN** it offers Continue, `I continued this in…` and Read handover, and no `Hand over…`

### Requirement: Menus and dialogs give focus back
Escape SHALL close an open menu, panel or dialog of the session pages, and focus SHALL return to the button that opened it. A menu SHALL work with the arrow keys, Enter and Escape alone, and only one SHALL be open at a time.

#### Scenario: Escape in a menu
- **WHEN** the user opens a row's menu and presses Escape
- **THEN** the menu closes and focus is on that row's "…" button

#### Scenario: Dialog opened from a menu
- **WHEN** a dialog opened from a menu item is closed with Escape
- **THEN** focus is on the "…" button

### Requirement: Hand over is on every session
Every session that is not Handed over SHALL offer `Hand over…`, which opens the flag dialog with Hand over chosen. When it cannot be used the button SHALL be off and its reason SHALL be shown as text.

#### Scenario: Session that needs an answer
- **WHEN** a session is Needs you
- **THEN** `Hand over…` is off with "Answer the question first."

#### Scenario: Ended session
- **WHEN** the user presses `Hand over…` on an Ended session
- **THEN** the flag dialog opens for that session with Hand over chosen

### Requirement: Sessions say where their work went
A Handed over session SHALL show "Waiting in Follow-ups" with a link to its trail on its row, card, session card and report line. A session whose handover was continued SHALL show "Continued in" with the other session, and that session SHALL show "Continues" with the first one, both as links. After an undo both lines SHALL go.

#### Scenario: Continued elsewhere
- **WHEN** session B picked up the handover of session A
- **THEN** A shows "Continued in B" and B shows "Continues A", on every surface

#### Scenario: Continued in the same session
- **WHEN** the session that wrote the handover got a new message
- **THEN** it shows neither line

#### Scenario: Undone
- **WHEN** the link is undone
- **THEN** both lines are gone and A shows "Waiting in Follow-ups"

### Requirement: A filled flag opens its follow-up
Pressing the filled flag of a message or a checkpoint SHALL open a small panel with the follow-up's status, the continuing session if any, View in Follow-ups and Mark done. After Mark done the panel SHALL say so and offer Undo. The flag SHALL stay filled.

#### Scenario: Mark done
- **WHEN** the user presses Mark done in the panel
- **THEN** the panel says it is under Done and offers Undo, and the flag stays filled

#### Scenario: View
- **WHEN** the user presses View in Follow-ups
- **THEN** the list opens at the follow-up's status

### Requirement: Cards offer Summarise on request
Each Timeline card SHALL offer Summarise in its menu. Pressing it SHALL open the confirmation with the estimate, then show the run and its result on the card. It SHALL be off with its reason as text while a turn runs, while a question waits, when nothing is new since the last summary, and on another device.

#### Scenario: Nothing new
- **WHEN** a session has no new text since its last summary
- **THEN** Summarise is off and says so with the time

#### Scenario: Confirmed
- **WHEN** the user confirms the estimate
- **THEN** the card shows the run, then the new summary

### Requirement: A failed handover can be tried again as it was
When a handover could not be written, the Timeline card SHALL say so with the reason and offer Try again, also after the dialog was closed. Try again SHALL open the flag dialog with Hand over chosen and the same note and point, as long as the Ledger was not restarted since.

#### Scenario: Dialog closed before the failure
- **WHEN** a handover from a message with a note fails after its dialog was closed, and the user presses Try again on the card
- **THEN** the flag dialog opens for that message with Hand over chosen and the note filled in

#### Scenario: Ledger restarted
- **WHEN** the Ledger was restarted after the failure
- **THEN** Try again opens the flag dialog for the whole session with an empty note

### Requirement: Rows and cards keep their flag count
A row, a Timeline card, a session card and a report line SHALL show "N flagged" beside the status when the session has flags. The Flagged only filter SHALL keep sessions with any flag.

#### Scenario: Two flags
- **WHEN** a session has one flagged checkpoint and one bookmarked message
- **THEN** its tag reads "2 flagged"

### Requirement: The list explains its rows and costs
The All sessions list SHALL say under it "Showing N of M. Child sessions are listed under the session that started them." and, when a cost is estimated, that subagent costs are always estimates and already inside their session's cost. A row whose folder is gone SHALL say "Folder no longer exists".

#### Scenario: Estimated cost
- **WHEN** a listed session's cost is an estimate
- **THEN** the line under the list explains the mark

### Requirement: The session card groups its actions
The session card SHALL show the status, the flag count, Flag and its main actions at the top: Continue, `I continued this in…` and Read handover for a Handed over session, `Hand over…` for any other. Copy resume command SHALL stay a button there. Delete session SHALL stay on the card with its caption about subagent transcripts and child sessions.

#### Scenario: Handed over card
- **WHEN** the card of a Handed over session opens
- **THEN** it shows "Waiting in Follow-ups", Continue, `I continued this in…`, Read handover and Copy resume command

#### Scenario: Working card
- **WHEN** the card of a Working session opens
- **THEN** it offers no resume command and says it shows once the turn ends

### Requirement: The progress report uses the follow-up words
The report SHALL say "Finished means Ended or Handed over. Sessions still running are listed separately." A finished line SHALL show Handed over with "Waiting in Follow-ups" and See the trail, or "Continued in" with the session. Copy as text SHALL say how many lines were copied and show a preview, and SHALL be off with the reason when nothing is finished.

#### Scenario: Handed over line
- **WHEN** a finished session is Handed over
- **THEN** its line shows "Waiting in Follow-ups" and See the trail opens its follow-up

#### Scenario: Nothing finished
- **WHEN** no session finished in the range
- **THEN** the report says so and Copy as text is off with the reason

## MODIFIED Requirements

### Requirement: The session card lists messages with a flag on each
The session detail card SHALL have a Messages section listing the session's messages in order, a page at a time, each with its role, time and text, and a header tag "N flagged messages" when any are flagged. Each message SHALL have one flag button named for its message. On a pointing device the flag SHALL show while the pointer is on the message or the keyboard focus is inside it; on a touch screen it SHALL always show. A flagged message SHALL show a filled flag that stays visible, with a chip of its kind and status. A remote device SHALL see the flags but have no way to change them.

#### Scenario: Hover shows the flag
- **WHEN** the pointer rests on an unflagged message
- **THEN** its flag button appears with a tooltip that says it opens the flag dialog

#### Scenario: Keyboard
- **WHEN** keyboard focus moves into a message
- **THEN** its flag button shows and can be pressed with the keyboard

#### Scenario: Flagged with no issue
- **WHEN** a message was flagged as a bookmark
- **THEN** it shows a filled flag and the chip "Bookmark · Waiting"

#### Scenario: Remove flag
- **WHEN** a message's follow-up is marked done
- **THEN** its flag stays filled and the chip reads Done

### Requirement: The Timeline card words its status, result and handover
A Timeline card SHALL show "Result" (the session's own summary) for an Ended or Handed over session and "Now" otherwise, a meta line "Started <time> · working <duration>" (Working, Working in background) or "Started <time> · ran <duration>" (Ended, Handed over), and a "Summary failed" chip beside the status badge while its summary could not be written. A handed over card SHALL say when the handover note was written and that the next step is Continue. The Months picker SHALL show one year at a time with Previous and Next year (Next off in the latest year), keep Done off until a month is ticked and say why ("Tick at least one month, then press Done. You can tick several, for example Nov and Dec."). An empty Timeline for the chosen filters SHALL name them ("No ended sessions are flagged" when Status and Flagged only are both on).

#### Scenario: Summary failed
- **WHEN** the last summary of a Your turn session failed
- **THEN** its card shows a "Summary failed" chip beside the Your turn badge, and the alert with Retry below

#### Scenario: Months picker
- **WHEN** the user opens Choose months and ticks nothing
- **THEN** Done is off and the line "Tick at least one month, then press Done." is shown

### Requirement: Copy resume command on session cards and rows
Every Timeline card and All sessions row SHALL offer Copy resume command in its menu, and every session card as a button. Pressing it SHALL copy two lines to the clipboard: `cd "<folder>"`, where the folder is the one the session was started in, then `claude --resume <session id>`. A menu SHALL stay open after a copy, so that its result can be read. On a Working or Working in background session the menu item SHALL be off with its reason, and the session card SHALL show no button.

#### Scenario: Copy the command
- **WHEN** the user presses Copy resume command on an Ended session started in the folder `C:\Users\<you>\Repos\the-ledger`
- **THEN** the clipboard holds `cd "C:\Users\<you>\Repos\the-ledger"` on the first line and `claude --resume <session id>` on the second

#### Scenario: Working session
- **WHEN** a session is Working or Working in background
- **THEN** the menu item is off with "No resume command while this session is working." and the session card shows no button

#### Scenario: Other statuses
- **WHEN** a session is Needs you, Your turn, Handed over or Ended
- **THEN** the command can be copied

#### Scenario: Session left its start folder
- **WHEN** a session later changed to a folder outside the one it was started in
- **THEN** the action is on and the copied command uses the start folder

#### Scenario: Handover issue view
- **WHEN** the user copies the command for the same session in the Continue dialog and that session changed directory
- **THEN** the copied command uses the folder that session was started in

## REMOVED Requirements

### Requirement: List rows say what they mean for resuming
**Reason**: The row's actions and reasons moved into its menu.
**Migration**: See "Session actions sit in one menu" and "The list explains its rows and costs".

### Requirement: The session card header shows status and flags
**Reason**: The card's actions follow the new design.
**Migration**: See "The session card groups its actions".

### Requirement: The progress report marks handed over sessions
**Reason**: The report uses the follow-up words.
**Migration**: See "The progress report uses the follow-up words".

### Requirement: The Timeline card shows its flags
**Reason**: The count is the same on every surface, and the Issue line is gone.
**Migration**: See "Rows and cards keep their flag count".

### Requirement: Handover issue lines on cards and in the confirmation
**Reason**: Issues are gone.
**Migration**: See "Sessions say where their work went". When a follow-up could not be made, the card still offers the retry of handover-issue.

### Requirement: Timeline cards offer Summarise and Write handover
**Reason**: Handing over goes through the flag dialog.
**Migration**: See "Cards offer Summarise on request" and "Hand over is on every session".
