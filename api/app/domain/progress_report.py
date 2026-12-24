"""The progress report: finished sessions per project, and optionally what is still going.

Pure rules. One function builds the structure from Timeline cards and one writes it as Markdown, so the
dashboard, the copied text and the MCP tool all say the same thing."""

from __future__ import annotations

from datetime import datetime, timedelta, tzinfo
from typing import Any, Mapping, Optional, Sequence

from app.domain.follow_up_trace import no_links
from app.domain.session_status import SessionStatus
from app.domain.timeline import RANGES, DEFAULT_RANGE

GROUP_BY = ("project", "time")
RANGE_NAMES = {"day": "Past day", "week": "Past week", "month": "Past month"}
_COMPLETED = (SessionStatus.ENDED.value, SessionStatus.HANDED_OVER.value)
_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_WHY_LIMIT = 160
_NOTE_LIMIT = 200
_ALL_PROJECTS = "All projects"
_NO_PROJECT = "(no project)"


def check_group_by(value: str) -> str:
    if value not in GROUP_BY:
        raise ValueError(f"group_by must be one of {', '.join(GROUP_BY)}")
    return value


def is_completed(card: Mapping[str, Any]) -> bool:
    return card["status"] in _COMPLETED


def _day(value: datetime) -> str:
    return f"{value.day} {_MONTH_NAMES[value.month - 1]}"


def range_label(range_name: Optional[str], months: Sequence[str], now: datetime, zone: tzinfo) -> str:
    """"Past week, 9 Dec to 16 Dec 2026", or the chosen months as "Nov 2026, Dec 2026"."""
    if months:
        return ", ".join(f"{_MONTH_NAMES[int(month[5:]) - 1]} {month[:4]}" for month in months)
    name = range_name or DEFAULT_RANGE
    start = (now - RANGES[name]).astimezone(zone)
    end = now.astimezone(zone)
    return f"{RANGE_NAMES[name]}, {_day(start)} to {_day(end)} {end.year}"


def _one_line(text: str, limit: int) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else flat[: limit - 1].rstrip() + "…"


def _stamp(iso: Optional[str], zone: tzinfo) -> str:
    if not iso:
        return "--"
    moment = datetime.fromisoformat(iso).astimezone(zone)
    return f"{moment.strftime('%a')} {_day(moment)}, {moment:%H:%M}"


def _title(card: Mapping[str, Any]) -> str:
    return card["title"] or _one_line(card["why"], _WHY_LIMIT) or "Untitled session"


def _completed_item(card: Mapping[str, Any], outcome: Optional[Mapping[str, Any]], outcome_text: str, zone: tzinfo) -> dict[str, Any]:
    return {
        "session_id": card["session_id"],
        "title": _title(card),
        "why": _one_line(card["why"], _WHY_LIMIT),
        "project": card["project"],
        "git_branch": card["git_branch"],
        "completed_at": card["updated_at"],
        "when": _stamp(card["updated_at"], zone),
        "status": card["status"],
        "follow_up": card.get("follow_up") or no_links(),
        "flag_count": card.get("flag_count", 0),
        "outcome": dict(outcome) if outcome else None,
        "outcome_text": outcome_text,
    }


def _going_item(card: Mapping[str, Any]) -> dict[str, Any]:
    checkpoint = card.get("latest_checkpoint")
    note = checkpoint["summary"] if checkpoint and checkpoint["state"] == "ok" else ""
    return {
        "session_id": card["session_id"],
        "title": _title(card),
        "project": card["project"],
        "git_branch": card["git_branch"],
        "status": card["status"],
        "status_label": card["status_label"],
        "quiet_minutes": card["quiet_minutes"],
        "note": _one_line(note, _NOTE_LIMIT),
        "follow_up": card.get("follow_up") or no_links(),
        "flag_count": card.get("flag_count", 0),
    }


def build_report(
    cards: Sequence[Mapping[str, Any]],
    outcomes: Mapping[str, Optional[Mapping[str, Any]]],
    outcome_texts: Mapping[str, str],
    include_ongoing: bool,
    group_by: str,
    zone: tzinfo,
) -> dict[str, Any]:
    """The report's sections. `outcomes` and `outcome_texts` are keyed by session id.

    Sections are one per project (A to Z) for `project`, or a single "All projects" section for `time`.
    Each lists completed tasks newest first; `ongoing` is empty unless `include_ongoing`."""
    ordered = sorted(cards, key=lambda card: card["updated_at"] or "", reverse=True)
    sections: dict[str, dict[str, Any]] = {}
    for card in ordered:
        completed = is_completed(card)
        if not completed and not include_ongoing:
            continue
        name = (card["project"] or _NO_PROJECT) if group_by == "project" else _ALL_PROJECTS
        section = sections.setdefault(name, {"name": name, "completed": [], "ongoing": []})
        if completed:
            section["completed"].append(
                _completed_item(card, outcomes.get(card["session_id"]), outcome_texts.get(card["session_id"], ""), zone)
            )
        else:
            section["ongoing"].append(_going_item(card))
    projects = [sections[name] for name in sorted(sections, key=str.lower)]
    return {
        "projects": projects,
        "completed_count": sum(len(p["completed"]) for p in projects),
        "ongoing_count": sum(len(p["ongoing"]) for p in projects),
    }


def _counts(section: Mapping[str, Any]) -> str:
    return f"{len(section['completed'])} finished, {len(section['ongoing'])} still going"


def render_markdown(report: Mapping[str, Any], label: str, group_by: str) -> str:
    """The report as Markdown. Ends with one newline."""
    lines = [f"# Progress report: {label}", ""]
    if not report["projects"]:
        lines.append("_No sessions in this range._")
    for section in report["projects"]:
        lines += [f"## {section['name']}", "", _counts(section), ""]
        if section["completed"]:
            lines += ["### Finished", ""]
            for item in section["completed"]:
                prefix = f"[{item['project']}] " if group_by == "time" and item["project"] else ""
                outcome = f" ({item['outcome_text']})" if item["outcome_text"] else ""
                lines.append(f"- {item['when']}: {prefix}{item['title']}{outcome}")
                if item["why"]:
                    lines.append(f"  - Why: {item['why']}")
            lines.append("")
        else:
            lines += ["_No finished sessions in this range._", ""]
        if section["ongoing"]:
            lines += ["### Still going", ""]
            for item in section["ongoing"]:
                quiet = f", quiet for {item['quiet_minutes']} min" if item["quiet_minutes"] else ""
                branch = f" ({item['git_branch']})" if item["git_branch"] else ""
                lines.append(f"- {item['title']}: {item['status_label']}{quiet}{branch}")
                if item["note"]:
                    lines.append(f"  - {item['note']}")
            lines.append("")
    return "\n".join(lines).rstrip("\n") + "\n"
