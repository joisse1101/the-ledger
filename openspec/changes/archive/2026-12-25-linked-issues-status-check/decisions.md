# Decisions

- take-it-away: A GitLab token in the environment | use it, leave it out | leave it out | it wins over the stored sign-in, and older versions of the tool may send it to any server
- take-it-away: How a sign-in is proven | try the request, ask `glab auth status` first | ask first | a pasted link must not decide which server gets a request
- take-it-away: Reason when one server of several cannot be reached | reuse another reason, a reason of its own | a reason of its own | the design files have words only for when no server is reached, and none of the three row reasons is true here
- take-it-away: Failures the design files do not name | hide them, a general reason | a general reason | an issue that could not be checked must never look checked
- take-it-away: GitHub's `duplicate` | a status of its own, Closed | Closed | the design files name only Closed as not planned beside Closed
- take-it-away: Is being offline saved | yes, no | no | the design keeps the last statuses and their time, and the next page load should not show an old network failure
- take-it-away: One request or a background job | request, job | request | a follow-up has a few issues, and the user waits at the button
- run: What a failed `glab auth status` means | always not signed in, read its text | read its text | its exit code is the same without a sign-in and without a network
- run: An issue that was moved to another repo | show the new one, not found | not found | the answer is about another issue than the one the user linked
- run: The folder the tools run in | the temp folder, the root of the drive | the root of the drive | it always exists and no repo lies above it, so no repo's settings are used
- archive: Which change to archive | the active changes | linked-issues-status-check | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
