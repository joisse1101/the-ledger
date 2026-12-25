"""Continue: the prompt that takes a follow-up up again, and the note file a Fix later or a Bookmark gets for it.

The route checks locality. Nothing here calls Claude, and nothing is recorded on the follow-up: a pickup is
found later, by the number the prompt names."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Optional

from app import deps
from app.core.linked_issue import IssueRef
from app.domain import follow_up_trace
from app.repositories import session_log_store as store
from app.services import follow_up_service, handover_files, session_log_service
from app.services.errors import Conflict

HANDOVER_FILE_GONE = "The handover file can no longer be found"

AVAILABLE = "available"
OPEN = "open"
DELETED = "deleted"
FOLDER_GONE = "folder-gone"


def _folder_of(session: Optional[dict[str, Any]]) -> str:
    """The folder a session was started in, else the one it last worked in; "" for a deleted session."""
    if session is None or session["deleted"]:
        return ""
    return session["folder"] or session_log_service.start_folder_of(session["session_id"])


def _same_session(session: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The session that could be resumed, and whether it can be."""
    if session is None:
        return None
    folder = _folder_of(session)
    if session["deleted"]:
        state = DELETED
    elif deps.live.is_live_now(session["session_id"]):
        state = OPEN
    elif not folder or not Path(folder).is_dir():
        state = FOLDER_GONE
    else:
        state = AVAILABLE
    return {"session_id": session["session_id"], "title": session["title"], "folder": folder, "state": state}


def _title_of_flag_session(follow_up: dict[str, Any], flag: dict[str, Any]) -> str:
    if flag["session_title"]:
        return flag["session_title"]
    # A deleted session keeps the title its events saved.
    named = (step["session_title"] for step in follow_up["steps"] if step["session_id"] == flag["session_id"])
    return next(filter(None, named), flag["session_id"])


def _issues(follow_up: dict[str, Any]) -> tuple[IssueRef, ...]:
    """The linked issues without their titles and states, which no prompt or note file holds."""
    return tuple(
        IssueRef(issue["provider"], issue["host"], issue["repo"], issue["number"]) for issue in follow_up["issues"]
    )


def _facts(follow_up: dict[str, Any]) -> handover_files.Continued:
    flag = next(iter(follow_up["flags"]), None)
    facts = {
        "follow_up_id": follow_up["id"], "kind": follow_up["kind"], "title": follow_up["title"],
        "note": follow_up["note"],
        "issues": _issues(follow_up),
    }
    if flag is not None:
        facts.update(
            point=flag["type"], flagged_text=flag["excerpt"],
            session_title=_title_of_flag_session(follow_up, flag),
            flagged_at=flag.get("message_at") or flag.get("row_at") or flag["flagged_at"],
        )
    elif follow_up["notes"]:
        facts.update(flagged_text=follow_up["notes"][0]["text"])
    return handover_files.Continued(**facts)


def _flagged_sections(follow_up: dict[str, Any]) -> list[str]:
    """Where the follow-up was flagged and the text kept from there, one section each."""
    sections = []
    for flag in follow_up["flags"]:
        what = "Message" if flag["type"] == "message" else "Checkpoint"
        at = handover_files.local_time(
            flag.get("message_at") or flag.get("row_at") or flag["flagged_at"], "%Y-%m-%d %H:%M"
        )
        own_note = f"\n\nNote on this flag: {flag['note']}" if flag["note"] else ""
        sections.append(
            f'### {what} from session "{_title_of_flag_session(follow_up, flag)}", {at}\n\n'
            f"{flag['excerpt']}{own_note}"
        )
    for note in follow_up["notes"]:
        at = handover_files.local_time(note["created_at"], "%Y-%m-%d %H:%M")
        sections.append(f"### Note written {at}\n\n{note['text']}")
    if not follow_up["flags"] and follow_up["flagged_in"]:
        origin = follow_up["flagged_in"]
        at = handover_files.local_time(origin["at"], "%Y-%m-%d %H:%M")
        sections.append(f'### Flagged on session "{origin["title"]}", {at}')
    return sections


def _file_body(follow_up: dict[str, Any]) -> str:
    number = f"FU-{follow_up['id']}"
    label = follow_up_trace.KIND_LABELS[follow_up["kind"]]
    title = " ".join(follow_up["title"].split())
    block = handover_files.issue_block(_issues(follow_up))
    issues = f"{block}\n" if block else ""
    flagged = "\n\n".join(_flagged_sections(follow_up)) or "None"
    return (
        f"---\nname: Follow-up {number}: {title}\n"
        f"description: Ledger follow-up {number} ({label}); read it when asked to continue it\n"
        "type: project\n---\n\n"
        f"# {title}\n\nLedger follow-up {number}, {label}.\n{issues}\n"
        f"## Note\n\n{follow_up['note'] or 'None'}\n\n"
        f"## Flagged\n\n{flagged}\n"
    )


def _handover_prompt(follow_up: dict[str, Any], folder: str) -> tuple[Optional[str], str, str]:
    """`(prompt, reason, file reference)` of a handover follow-up."""
    handover = store.latest_handover_of_follow_up(follow_up["id"])
    if handover is not None:
        pointer = handover["pointer"]
        path = handover_files.handover_path(session_log_service.cwd_of(handover["session_id"]), handover)
        if not pointer:
            return None, handover_files.NO_FILE_REASON, ""
    else:
        # The handover row went with its deleted session; the file it wrote stays in project memory.
        pointer = next((s["pointer"] for s in reversed(follow_up["steps"]) if s["pointer"]), "")
        if not pointer:
            return None, handover_files.NO_FILE_REASON, ""
        path = handover_files.find_in_memory(pointer)
        if path is None:
            return None, HANDOVER_FILE_GONE, ""
    reference = handover_files.file_reference(path, folder)
    return handover_files.handover_prompt(reference, follow_up["id"], _issues(follow_up)), "", reference


def _note_prompt(follow_up: dict[str, Any], folder: str) -> tuple[str, str, str]:
    """`(prompt, "", file reference)` of a Fix later or a Bookmark, after saving its note file."""
    path = None
    if folder:
        path = handover_files.write_note_file(folder, follow_up["id"], follow_up["title"], _file_body(follow_up))
    reference = "" if path is None else handover_files.file_reference(path, folder)
    return handover_files.continue_prompt(_facts(follow_up), reference), "", reference


def prompt_for(follow_up_id: int) -> dict[str, Any]:
    """The prompt to continue a follow-up and where to start: `{prompt, reason, file, folder, folder_exists,
    same_session}`. NotFound for an unknown follow-up; Conflict for a Done one."""
    follow_up = follow_up_service.get_follow_up(follow_up_id)
    if follow_up["status"] == follow_up_trace.DONE_STATUS:
        raise Conflict("This follow-up is done. Reopen it first.")
    current, origin = follow_up["current_session"], follow_up["flagged_in"]
    same_session = _same_session(current or origin)
    # A deleted continuing session still leaves the folder of the one the follow-up came from.
    folder = _folder_of(current) or _folder_of(origin)
    build = _handover_prompt if follow_up["kind"] == follow_up_trace.HANDOVER else _note_prompt
    prompt, reason, reference = build(follow_up, folder)
    return {
        "prompt": prompt, "reason": reason, "file": reference, "folder": folder,
        "folder_exists": bool(folder) and Path(folder).is_dir(), "same_session": same_session,
    }
