# follow-ups Specification

## Purpose

A follow-up is one thing the user flagged to come back to. This capability defines its kinds, statuses and history, how the Ledger notices that the work was continued, and how the user links, undoes, closes and reopens it.

## Requirements

### Requirement: One new flag makes one follow-up
Every flag the user saves on a session, a message, a checkpoint or a note, and every handover, SHALL make exactly one follow-up, saved together with the flag. A follow-up SHALL keep a title, an optional note, the project, where it was flagged, when, and its linked issues, if any. It SHALL stay readable after its session is deleted.

#### Scenario: Message bookmarked
- **WHEN** a message is flagged as a bookmark
- **THEN** one Bookmark follow-up exists that names the message and its session

#### Scenario: Two flags in one session
- **WHEN** two messages of one session are flagged
- **THEN** two follow-ups exist

#### Scenario: Saving fails halfway
- **WHEN** the flag is stored but its follow-up cannot be
- **THEN** neither is kept

#### Scenario: Session deleted
- **WHEN** the session of a follow-up is deleted
- **THEN** the follow-up keeps its title, note and session title, and says the session is deleted

### Requirement: A follow-up has one of three kinds and three statuses
A follow-up's kind SHALL be Fix later, Bookmark or Handover, and its status SHALL be Waiting, Picked up or Done. A new follow-up SHALL be Waiting. A pickup or a link SHALL make a handover Done and a Fix later Picked up, and SHALL leave a bookmark Waiting. Mark done SHALL make any follow-up Done.

#### Scenario: Handover continued
- **WHEN** a session continues a Waiting handover
- **THEN** the handover is Done and names that session

#### Scenario: Fix later continued
- **WHEN** a session is linked to a Waiting Fix later
- **THEN** it is Picked up, and Done only after the user marks it done

#### Scenario: Bookmark linked
- **WHEN** a session is linked to a bookmark
- **THEN** the bookmark names the session and stays Waiting

#### Scenario: Unknown value
- **WHEN** a kind or status outside these sets is written, even past the API
- **THEN** it is refused and nothing changes

### Requirement: Follow-ups are numbered
Each follow-up SHALL have a number shown as `FU-<n>` that never changes and is never given to another follow-up. A follow-up that comes from an older issue SHALL keep the issue's number.

#### Scenario: Old issue
- **WHEN** a store with issue 153 is upgraded
- **THEN** its follow-up is FU-153

#### Scenario: New number
- **WHEN** a follow-up is made after the upgrade
- **THEN** its number is higher than every number used before

### Requirement: A follow-up keeps its history
The Ledger SHALL record each step of a follow-up: flagged, handover written, picked up, linked by hand, marked done and reopened, each with its time, who or what caused it and the session it names. The status SHALL always be the one its steps give. Steps SHALL outlive the sessions they name.

#### Scenario: Steps in order
- **WHEN** a handover was written, picked up by a new session and reopened
- **THEN** its history lists the three steps, oldest first, and its status is Waiting

#### Scenario: Deleted session
- **WHEN** a session named in a step is deleted
- **THEN** the step stays, with the title the session had

### Requirement: The Ledger finds a handover's pickup
The Ledger SHALL mark a Waiting handover as picked up when the session that wrote it gets a message after the handover, or when another session that started after it has a first prompt with the handover's file name or its follow-up number, in the new or the older wording. The Ledger's own Claude runs SHALL never count, and neither SHALL a transcript change without a new message.

#### Scenario: Same session
- **WHEN** a handed-over session gets a new prompt
- **THEN** its handover is Done and names the same session

#### Scenario: New session from the prompt
- **WHEN** a session starts with the copied prompt
- **THEN** the handover is Done and names the new session

#### Scenario: Prompt copied before the upgrade
- **WHEN** a session starts with a prompt that says "Ledger issue #153"
- **THEN** the handover FU-153 is picked up

#### Scenario: Headless run quoting the prompt
- **WHEN** one of the Ledger's own Claude runs contains the file name
- **THEN** nothing is recorded

#### Scenario: No new message
- **WHEN** a transcript changes without a new message
- **THEN** the handover stays Waiting

### Requirement: The Ledger finds a Fix later or Bookmark pickup only from its prompt
A Waiting Fix later or Bookmark SHALL be picked up by itself only when another session, started after it was flagged, has a first prompt with its follow-up number. More messages in the session it was flagged in SHALL NOT count.

#### Scenario: Flagged session carries on
- **WHEN** a message is flagged Fix later and the same session gets more messages
- **THEN** the follow-up stays Waiting

#### Scenario: Prompt used
- **WHEN** a new session starts with a prompt that names FU-12
- **THEN** FU-12 is Picked up and names that session

### Requirement: The user can link a session by hand
The user SHALL be able to link any session the Ledger knows to a follow-up that is not Done. An unknown session SHALL be refused as not found, and a session that is already the linked one SHALL be refused as a conflict, with nothing recorded.

#### Scenario: Link
- **WHEN** an ended session is linked to a Waiting handover
- **THEN** the handover is Done and its history says the user linked it

#### Scenario: Unknown session
- **WHEN** the chosen session was deleted meanwhile
- **THEN** the request is refused as not found and the follow-up is unchanged

### Requirement: Undo restores what was there before
The user SHALL be able to undo a link, a pickup, Mark done or Reopen. Undo SHALL take back everything that one action recorded, and the follow-up SHALL return to the status its other steps give. Undoing a link SHALL also take back a later Mark done. An action that was already undone, or that came before a reopen that still counts, SHALL be refused as a conflict.

#### Scenario: Undo a link
- **WHEN** a hand link on a handover is undone
- **THEN** the handover is Waiting and names no continuing session

#### Scenario: Undo Mark done on a Picked up follow-up
- **WHEN** Mark done is undone on a Fix later that was Picked up
- **THEN** it is Picked up again with the same linked session

#### Scenario: Undo a link after Mark done
- **WHEN** a Fix later was linked, then marked done, and the link is undone
- **THEN** it is Waiting with no linked session

#### Scenario: Undo a reopen
- **WHEN** a Done handover that a session continued is reopened and the reopen is undone
- **THEN** it is Done again and names the same session

#### Scenario: Undo twice
- **WHEN** the same action is undone a second time
- **THEN** the request is refused and nothing changes

### Requirement: An undone pickup is not found again
After the user undoes a pickup or reopens a handover, the Ledger SHALL NOT record the same pickup again. A session found by its prompt SHALL never be found again for that follow-up. The session that wrote the handover SHALL count again only when it gets a message after the undo or the reopen.

#### Scenario: Undo holds
- **WHEN** a pickup by a new session is undone and the Ledger refreshes
- **THEN** the handover stays Waiting

#### Scenario: Reopen holds
- **WHEN** a handover closed by its own session is reopened and that session gets no message
- **THEN** the handover stays Waiting after every refresh

#### Scenario: Work goes on in the same session
- **WHEN** the session gets a new message after the undo
- **THEN** the handover is Done again

### Requirement: Done follow-ups can be reopened
Reopen SHALL set a Done follow-up back to Waiting and keep its history. A follow-up that is not Done SHALL refuse it as a conflict.

#### Scenario: Reopen
- **WHEN** a Done bookmark is reopened
- **THEN** it is Waiting and its history shows it was reopened

#### Scenario: Not done
- **WHEN** Reopen is asked for a Waiting follow-up
- **THEN** the request is refused and nothing changes

### Requirement: Handing over again updates or starts a follow-up
A new handover of a session whose handover is still Waiting SHALL update that follow-up. In every other case, also for a session that continued someone else's handover, it SHALL make a new follow-up.

#### Scenario: Still waiting
- **WHEN** a Handed over session is handed over again
- **THEN** there is one follow-up, with the newer note

#### Scenario: Session that continued a handover
- **WHEN** the session that picked up FU-14 is handed over
- **THEN** a second follow-up is Waiting and FU-14 stays Done

### Requirement: Follow-ups can be found through a session
Listing follow-ups for a session SHALL return those flagged in it, handed over from it or continued in it. A handover SHALL NOT count as a flag on any session.

#### Scenario: Continuing session
- **WHEN** follow-ups are listed for the session that picked up a handover
- **THEN** the handover is returned

#### Scenario: Not a flag
- **WHEN** a session has a Waiting handover and no other follow-up
- **THEN** its flag count is 0

### Requirement: Follow-ups change only on this PC, and reading changes nothing
Every request that makes or changes a follow-up SHALL be refused with 403 when it does not come from this machine. Reading follow-ups, their history or a tool's answer SHALL record nothing.

#### Scenario: Another device marks done
- **WHEN** a signed-in phone asks to mark a follow-up done
- **THEN** the answer is 403 and nothing changes

#### Scenario: Reading before a refresh
- **WHEN** the list is read before the Ledger noticed a pickup
- **THEN** the stored state is returned and no step is recorded

### Requirement: Older issues, flags and handovers become follow-ups once
Opening an older history store SHALL turn its data into follow-ups in one step that either completes or changes nothing. A handover issue SHALL become a Handover: Waiting when handed over, Done when resumed. Any other issue SHALL become a Waiting Fix later, or Picked up when a session was linked to it. A bookmark, or a flag with no issue, SHALL become a Waiting Bookmark. A resolved issue SHALL be Done.

#### Scenario: Resumed handover
- **WHEN** an older store holds a Resumed handover issue
- **THEN** its follow-up is Done and names the session that resumed it

#### Scenario: Filed issue
- **WHEN** an older store holds an issue filed on GitHub
- **THEN** its follow-up is a Waiting Fix later with the same GitHub link

#### Scenario: Second start
- **WHEN** the upgraded store is opened again
- **THEN** nothing changes

#### Scenario: Upgrade fails
- **WHEN** the upgrade stops halfway
- **THEN** the store holds the older data unchanged

### Requirement: The upgrade loses nothing
The upgrade SHALL keep every issue, flag, note, link and event readable. An older issue with several flags SHALL become one follow-up that lists all of them. The latest handover of a session SHALL become a follow-up also when it never had an issue. Before the upgrade the Ledger SHALL save a copy of the store next to it.

#### Scenario: Issue with three flags
- **WHEN** an older issue has two flagged checkpoints and one flagged message
- **THEN** one follow-up lists the three flags, oldest first

#### Scenario: Handover without an issue
- **WHEN** an older store holds a handover that never got an issue
- **THEN** it is a Waiting Handover follow-up

#### Scenario: Copy kept
- **WHEN** the upgrade has run
- **THEN** a copy of the store as it was before is next to it

### Requirement: Undo link can be taken back
Right after the user undoes a link or a pickup, the Ledger SHALL let them put it back. The same steps SHALL count again, with who made them and when, and the follow-up SHALL have the status it had before. Once any other step was recorded or undone on that follow-up, putting it back SHALL be refused as a conflict.

#### Scenario: Put back a pickup
- **WHEN** a pickup found by the Ledger is undone and then put back
- **THEN** the handover is Done, names the same session and still says the Ledger found it

#### Scenario: Something else happened since
- **WHEN** another session was linked after the undo and the first link is put back
- **THEN** the request is refused and nothing changes

### Requirement: Every follow-up that is not Done has a prompt to continue it
A follow-up that is not Done SHALL offer a short prompt for a new session that names the file to read first and the follow-up as "(Ledger follow-up FU-<n>)", except a handover whose note has no saved file, which SHALL say so. A Fix later SHALL start with what to fix, and a Bookmark with the bookmarked point. The prompt SHALL name the file alone when the session's folder exists, and give its full path when it does not.

#### Scenario: Handover
- **WHEN** the prompt of handover FU-14 is asked for
- **THEN** it says to continue the work in its handover file, to read it first, and names FU-14

#### Scenario: Fix later
- **WHEN** the prompt of Fix later FU-12 is asked for
- **THEN** it starts with the note's text, names every linked issue when there are any, the file to read and FU-12

#### Scenario: No file could be written
- **WHEN** a Fix later or a Bookmark is continued and the project's memory folder cannot be written
- **THEN** the prompt holds the note and the flagged text itself, and still names the follow-up

### Requirement: Continuing writes a note file for a Fix later or a Bookmark
When the user asks for the prompt of a Fix later or a Bookmark, the Ledger SHALL save a short file in the project's Claude Code memory folder with the title, the note, the flagged text, where it was flagged and every linked issue. Asking again SHALL update the same file. Flagging alone SHALL write no file. The memory index SHALL NOT list these files.

#### Scenario: First time
- **WHEN** Continue is pressed on a Fix later
- **THEN** one file with its details exists in the project's memory folder

#### Scenario: Second time
- **WHEN** Continue is pressed again after the note was edited
- **THEN** the same file holds the new note and there is no second file

#### Scenario: Issue linked since
- **WHEN** Continue is pressed again after a second issue was linked
- **THEN** the same file names both issues

#### Scenario: Another device
- **WHEN** another device asks for a prompt
- **THEN** the answer is 403 and no file is written

### Requirement: A handover can name where the work stopped
Handing over from a message or a checkpoint SHALL hand over the whole session, keep that point and the user's note on the handover's follow-up, and give both to the run that writes the note. The point SHALL show as flagged.

#### Scenario: From a message
- **WHEN** an Ended session is handed over from one of its messages with a note
- **THEN** one Handover follow-up names that message and holds the user's note, and the message shows as flagged

#### Scenario: The run fails
- **WHEN** the handover cannot be written
- **THEN** no follow-up is made and the message is not flagged

### Requirement: The Ledger suggests a likely continuation
For a Waiting handover the Ledger SHALL suggest at most one session: one of the same project that started after the handover and edited a file that the handed-over session also edited. With several, it SHALL be the one that shares the most files, then the one that started first. The suggestion SHALL carry its reason, with a shared file's name. The Ledger's own runs and helper sessions SHALL never be suggested.

#### Scenario: Same file
- **WHEN** a session of the same project started after the handover and edited `backup_history.py`, as the first one did
- **THEN** it is suggested, and the reason names `backup_history.py`

#### Scenario: Other project
- **WHEN** a session of another project edited a file with the same path
- **THEN** nothing is suggested

#### Scenario: Started before
- **WHEN** the other session started before the handover
- **THEN** it is not suggested

#### Scenario: Other kinds
- **WHEN** a Fix later is Waiting
- **THEN** nothing is suggested for it

### Requirement: A suggestion is linked only by the user
A suggestion SHALL change nothing by itself. The follow-up SHALL stay Waiting until the user answers yes, or marks it done while the suggestion shows, which SHALL also link the suggested session. The page SHALL say so before the click. One Undo SHALL take back both.

#### Scenario: Yes
- **WHEN** the user presses `Yes, link it`
- **THEN** the handover is Done and names that session as linked by the user

#### Scenario: Mark done with a suggestion
- **WHEN** the user marks a handover done while a suggestion shows
- **THEN** it is Done and linked to that session, and one Undo makes it Waiting with the suggestion again

#### Scenario: Suggestion changed meanwhile
- **WHEN** the suggested session is no longer the one the page showed
- **THEN** the request is refused as a conflict and nothing is linked

### Requirement: A refused suggestion does not come back
After `No, keep waiting` the Ledger SHALL NOT suggest that session for that follow-up again, unless the user undoes the no. Another session SHALL still be suggested later when it matches.

#### Scenario: No
- **WHEN** the user answers no and the Ledger refreshes
- **THEN** the follow-up is Waiting and that session is not suggested

#### Scenario: Undo the no
- **WHEN** the user undoes it
- **THEN** the same session is suggested again

#### Scenario: Next match
- **WHEN** another session edits the same file after a no
- **THEN** that other session is suggested

### Requirement: Several handovers can be marked done in one action
The Ledger SHALL mark a chosen set of Waiting handovers done in one action, from this PC only, and link each to the session the user confirmed for it, if any. Either all of them SHALL change or none. No session, handover or note SHALL be deleted.

#### Scenario: Three chosen
- **WHEN** three handovers are sent, two of them with a session
- **THEN** all three are Done and the two name their sessions

#### Scenario: One is no longer Waiting
- **WHEN** one of the chosen handovers was picked up meanwhile
- **THEN** the request is refused as a conflict that names it, and none changes

### Requirement: One undo restores exactly that set
Undo of such an action SHALL put back every handover it closed that is still as the action left it, with its links removed, and SHALL touch no other follow-up.

#### Scenario: Undo
- **WHEN** the action that closed three handovers is undone
- **THEN** exactly those three are Waiting, and each has its suggestion again

#### Scenario: One was reopened meanwhile
- **WHEN** the user reopened one of the three before the undo
- **THEN** the other two are Waiting and the reopened one is unchanged

### Requirement: A handover saved during a turn does not close itself
When a session saves its own handover while its turn runs, the rest of that turn SHALL NOT count as continuing the work. The session SHALL read Handed over once the turn ends. Only a message after that SHALL count as a pickup by the same session.

#### Scenario: The turn ends
- **WHEN** a session saves its handover and its turn then ends
- **THEN** the follow-up is Waiting and the session reads Handed over

#### Scenario: Later message
- **WHEN** the user sends that session a message afterwards
- **THEN** the handover is Done and names the same session

#### Scenario: The session closes at once
- **WHEN** the session's process exits right after the turn
- **THEN** the follow-up stays Waiting and the session reads Handed over

### Requirement: A follow-up holds a list of linked issues
A follow-up of any kind SHALL hold any number of linked issues. Every answer that describes a follow-up, or a flag with its follow-up, SHALL carry them as a list in the order they were linked, each with its link, whether it is on GitHub or GitLab, its server, repo and number, its last known status and title, and when it was last checked. A follow-up without linked issues SHALL carry an empty list.

#### Scenario: Two issues
- **WHEN** a follow-up with two linked issues is read
- **THEN** both are in its list, the one linked first in front

#### Scenario: Never checked
- **WHEN** an issue was linked and never checked
- **THEN** its status is Not checked, and it has no title and no check time

#### Scenario: Same issue twice
- **WHEN** an issue that is already linked to a follow-up is written to it again, even past the API
- **THEN** it is refused and the list is unchanged

### Requirement: An older single link becomes a linked issue
Opening a history store in which a follow-up holds one issue link SHALL turn each link into a linked issue of the same follow-up, in one step that either completes or changes nothing. Before that the Ledger SHALL save a copy of the store next to it. A link that cannot be read as an issue SHALL be kept as text at the end of the follow-up's note.

#### Scenario: Link moved
- **WHEN** an older store holds a follow-up with a GitHub issue link
- **THEN** the follow-up has that issue as its one linked issue, Not checked

#### Scenario: Unreadable link
- **WHEN** the older link is not the address of an issue
- **THEN** the follow-up's note ends with the link, and it has no linked issue

#### Scenario: Second start
- **WHEN** the upgraded store is opened again
- **THEN** nothing changes and no other copy is saved

#### Scenario: Upgrade fails
- **WHEN** the upgrade stops halfway
- **THEN** the store holds the older data unchanged

#### Scenario: Store from before follow-ups
- **WHEN** a store that still holds issues is opened
- **THEN** each filed issue's link is a linked issue of its follow-up

### Requirement: The user can link existing issues to a follow-up
The user SHALL be able to add one or more existing issues to a follow-up of any kind and status, from this PC only. Several entries SHALL be separated by spaces, commas or line breaks. Each valid entry SHALL be linked. Each refused entry SHALL come back as it was typed, with the reason of the first one. Linking SHALL change neither the status nor the history of the follow-up.

#### Scenario: Several at once
- **WHEN** a GitHub link, a gitlab.com link and a link to a self-hosted GitLab are added together
- **THEN** the follow-up has all three, Not checked, in the order they were typed

#### Scenario: One of two is wrong
- **WHEN** a valid link and `mock-api/45` are added together
- **THEN** the valid one is linked, and `mock-api/45` comes back with "is not an issue link or number."

#### Scenario: Handover
- **WHEN** an issue is added to a Done handover
- **THEN** it is linked and the handover stays Done

#### Scenario: Another device
- **WHEN** a signed-in phone asks to add an issue
- **THEN** the answer is 403 and nothing is linked

### Requirement: Only issue links of GitHub and GitLab are accepted
The Ledger SHALL accept an issue link of github.com, and a GitLab issue link in the form `/-/issues/<n>` or `/-/work_items/<n>` on any server. A server with `gitlab` in its name SHALL also be accepted without the `/-/` part. A query or an anchor after the number SHALL be ignored. Everything else SHALL be refused, among it links to pull requests, merge requests and other GitHub servers, and links that carry a user name or a password.

#### Scenario: Work item link
- **WHEN** `https://gitlab.example.com/bob/mock-api/-/work_items/45` is added
- **THEN** issue 45 of `bob/mock-api` on that server is linked

#### Scenario: Pull request
- **WHEN** a github.com link to a pull request is added
- **THEN** it is refused as not an issue link or number

#### Scenario: Another GitHub server
- **WHEN** an issue link on `github.example.com` is added
- **THEN** it is refused as not an issue link or number

#### Scenario: Address with odd characters
- **WHEN** a link's server or repo holds characters that such names cannot have
- **THEN** it is refused and no command is run with it

### Requirement: A number means the project's own repo
A number, with or without `#`, SHALL mean the issue with that number in the repo of the follow-up's project, on GitHub or GitLab as that repo is. When the project has no repo the Ledger knows as GitHub or GitLab, or more than one, a number SHALL be refused with a request for the full link.

#### Scenario: GitHub project
- **WHEN** `#123` is added to a follow-up of a project whose repo is `alice/mock-app` on github.com
- **THEN** issue 123 of `alice/mock-app` on GitHub is linked

#### Scenario: GitLab project
- **WHEN** `45` is added to a follow-up of a project whose repo is on `gitlab.example.com`
- **THEN** issue 45 of that repo on that server is linked

#### Scenario: No repo
- **WHEN** a number is added to a follow-up of a project without a repo
- **THEN** it is refused with "This project has no GitHub or GitLab repo. Paste the full link instead."

#### Scenario: Two projects of one name
- **WHEN** two known projects have the follow-up's project name and different repos
- **THEN** a number is refused and the full link is asked for

### Requirement: An issue is linked to a follow-up once
Adding an issue that is already linked to the follow-up SHALL be refused with its name and "is already added.". The two GitLab link forms, a number and a link, and different letter case SHALL count as the same issue. The same repo and number on another server SHALL be another issue.

#### Scenario: Both GitLab forms
- **WHEN** issue 45 is linked and its `/-/work_items/45` link is added
- **THEN** it is refused as already added

#### Scenario: Other server
- **WHEN** `bob/mock-api` issue 7 of gitlab.com is linked and issue 7 of the same path on `gitlab.example.com` is added
- **THEN** both are linked

### Requirement: A linked issue can be removed and put back
The user SHALL be able to remove a linked issue from a follow-up of any kind, from this PC only, and to undo that. Removing SHALL change nothing on GitHub or GitLab. Undo SHALL put the issue back in its place with its last known status, title and check time. When the same issue was linked again meanwhile, or the removal was already undone, Undo SHALL be refused as a conflict.

#### Scenario: Undo
- **WHEN** the first of two linked issues is removed and the removal is undone
- **THEN** it is first again, with the status it had

#### Scenario: Linked again meanwhile
- **WHEN** a removed issue is added again and the removal is then undone
- **THEN** the request is refused and the issue is linked once

#### Scenario: Another device
- **WHEN** a signed-in phone asks to remove an issue
- **THEN** the answer is 403 and the issue stays linked

### Requirement: Linking asks no server
Reading pasted text, adding, removing and putting back an issue SHALL send nothing to GitHub, GitLab or any other server, so that they work without a network. Whether the issue exists SHALL NOT be checked then.

#### Scenario: No network
- **WHEN** an issue is added while the PC is offline
- **THEN** it is linked, Not checked

### Requirement: Linked issues are checked only when the user asks
The Ledger SHALL ask GitHub or GitLab for the status of linked issues only when the user asks for a check of one follow-up, from this PC. One check SHALL cover every linked issue of that follow-up and of no other. Nothing else SHALL start a check: not reading, listing, linking, refreshing, a timer or a tool.

#### Scenario: Check
- **WHEN** the user checks a follow-up with a GitHub and a GitLab issue
- **THEN** both are asked for once, and no issue of another follow-up is

#### Scenario: Everything else
- **WHEN** follow-ups are listed, opened, changed and refreshed
- **THEN** no request for an issue's status is made

#### Scenario: Another device
- **WHEN** a signed-in phone asks for a check
- **THEN** the answer is 403 and no server is asked

#### Scenario: Nothing linked
- **WHEN** a check is asked for on a follow-up without linked issues
- **THEN** the request is refused as invalid

### Requirement: A check saves each issue's status, title and time
A check SHALL save for each issue its status, its title and the time of the check, and they SHALL be shown until the next check. The status SHALL be Open, Closed, or on GitHub also Closed as not planned. Changing the follow-up's own status, by Mark done, Reopen or Undo, SHALL change none of them.

#### Scenario: One open, one closed
- **WHEN** a check finds one issue open and one closed
- **THEN** both statuses, titles and the time are saved and returned

#### Scenario: Not planned
- **WHEN** GitHub says an issue was closed as not planned
- **THEN** its status is Closed as not planned

#### Scenario: Marked done afterwards
- **WHEN** a checked follow-up is marked done and that is undone
- **THEN** its issues have the same status and check time as before

#### Scenario: Removed during the check
- **WHEN** an issue is removed while the check runs
- **THEN** it stays removed, and the others are saved

### Requirement: One issue can fail without the others
When an issue cannot be checked, the others SHALL still be checked and saved. The failed one SHALL carry the reason and keep its last known status and title. The reasons SHALL tell apart: no access or not found; the command-line tool missing or not signed in; the server could not be reached; and any other failure.

#### Scenario: No access
- **WHEN** one of two issues was deleted or cannot be read by the signed-in user
- **THEN** it carries that reason, and the other one's status is saved

#### Scenario: Tool missing
- **WHEN** the GitLab command-line tool is not installed or not signed in to the issue's server
- **THEN** that issue says so, and the GitHub issues are checked

#### Scenario: Number of a pull request
- **WHEN** a linked GitHub number turns out to be a pull request
- **THEN** that issue carries the reason not found

#### Scenario: Checked again
- **WHEN** a later check of the failed issue works
- **THEN** its status is saved and the reason is gone

### Requirement: Without a network the last known statuses stay
When none of the issues could be checked because no server could be reached, the check SHALL save nothing, SHALL say so, and the last known statuses and check times SHALL stay as they were.

#### Scenario: Offline
- **WHEN** the PC has no network and a follow-up checked two hours ago is checked
- **THEN** the answer says that no server was reached, and the statuses and the time are those of two hours ago

### Requirement: A check contacts only servers the user is signed in to
A check SHALL contact a GitLab server only when the GitLab command-line tool is signed in to that server, and SHALL never send it a credential of another server. The server, repo and number of a link SHALL be passed as separate values, never through a command shell. Log records SHALL NOT contain an issue's link, title, server or repo, or the error text of a tool.

#### Scenario: Unknown server
- **WHEN** an issue on a server the tool is not signed in to is checked
- **THEN** the issue says that the tool is not installed or not signed in, and no issue is asked for on that server

#### Scenario: Token meant for another server
- **WHEN** a GitLab token is set in the environment of the Ledger and an issue on another server is checked
- **THEN** that token is not used

#### Scenario: Failure in the log
- **WHEN** a check fails
- **THEN** the log names the follow-up, the tool and the kind of failure, and nothing of the issue

### Requirement: The Continue prompt names every linked issue
The Continue prompt of a Fix later, a Bookmark and a Handover SHALL list every linked issue, each on its own line with GitHub or GitLab, the repo with the number, and the full link. The list SHALL never be shortened. It SHALL NOT hold issue titles, because other people write them. Without linked issues the prompt SHALL hold nothing about issues. However many issues are linked, a session started with the prompt SHALL be found as the one that continues the follow-up.

#### Scenario: Handover with two issues
- **WHEN** the prompt of a handover with a GitHub and a self-hosted GitLab issue is asked for
- **THEN** it lists both with their links, the GitLab one with its server

#### Scenario: Long note
- **WHEN** a Fix later has a long note and ten linked issues
- **THEN** the note is cut and all ten issues are listed

#### Scenario: Checked issue
- **WHEN** a linked issue has a title from a check
- **THEN** the prompt does not hold that title

#### Scenario: Picked up
- **WHEN** a new session starts with a prompt that lists two issues, or fifty
- **THEN** the follow-up is found and picked up as before
