# Decisions

- take-it-away: An old `-HandoverCommand` switch | accept and ignore it, remove it | remove it | issue #182 asks for no mention of it, and the upgrade text covers unattended installs
- take-it-away: Where the release text goes | a wiki page, the pull request and the release | the pull request and the release | the repo has no changelog, and a wiki note would name the command again
- take-it-away: The reason text during a turn | a new text that names the toolkit's skill, the shared reason | the shared reason | issue #182 says to describe the tool without naming a command
- take-it-away: A test in place of `test_handover_skill.py` | a contract test, none | none | the toolkit tests its skill, and `save_handover` refuses a file that is too long
- take-it-away: The leftover search excludes | only the archive, all of `openspec/` | all of `openspec/` until the archive | the main specs and this change name the command until the change is archived
- run: Task 2.1 asks for a test that names the removed field, and issue #182 forbids the name | a test by name, a test of the exact set of keys | a test of the exact set of keys | it proves the field is gone without naming it, so the first search of task 4.1 must find nothing
- archive: Which change to archive | the active changes | remove-handover-command | named by the run
- archive: Sync the delta specs into the main specs | sync, archive without syncing | sync | run mode syncs without asking
