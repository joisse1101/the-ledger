"""The progress report: the Timeline's sessions in range, grouped and written as Markdown.

The dashboard route and the MCP tool both call `get_report`, so they return the same text."""

from __future__ import annotations

from datetime import datetime, timezone, tzinfo
from typing import Any, Optional, Sequence

from app.domain import progress_report as report_rules
from app.domain import timeline
from app.repositories import claude_transcripts
from app.services import outcome_service, session_log_service
from app.services.errors import InvalidInput


def _local_zone() -> tzinfo:
    return datetime.now().astimezone().tzinfo or timezone.utc


def get_report(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    include_ongoing: bool = False,
    group_by: str = "project",
    status: str = "all",
    flagged_only: bool = False,
    now: Optional[datetime] = None,
    zone: Optional[tzinfo] = None,
) -> dict[str, Any]:
    """`{range_label, markdown, projects, completed_count, ongoing_count, status_counts}`; see `report_rules.build_report`."""
    try:
        report_rules.check_group_by(group_by)
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    moment = now or datetime.now(timezone.utc)
    timeline_result = session_log_service.get_timeline(range_name, months, projects, status, flagged_only, moment)
    cards = timeline_result["cards"]
    finished = [card for card in cards if report_rules.is_completed(card)]
    outcomes = _outcomes(finished)
    texts = {sid: outcome_service.outcome_text(found) for sid, found in outcomes["found"].items()}
    local = zone or _local_zone()
    body = report_rules.build_report(
        cards, outcomes["json"], texts, include_ongoing, group_by, local
    )
    label = report_rules.range_label(range_name, months, moment, local)
    return {
        "range_label": label,
        "markdown": report_rules.render_markdown(body, label, group_by),
        **body,
        "status_counts": timeline_result["status_counts"],
    }


def _outcomes(finished: Sequence[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Each finished session's pull request, by session id: `found` (the lookup result) and `json` (its shape)."""
    transcripts = {t.session_id: t for t in claude_transcripts.load_transcripts([card["session_id"] for card in finished])}
    keys = {
        card["session_id"]: outcome_service.folder_key(transcripts[card["session_id"]].cwd, card["git_branch"])
        for card in finished
        if card["session_id"] in transcripts and transcripts[card["session_id"]].cwd
    }
    answers = outcome_service.lookup.lookup_all(list(keys.values()))
    found = {sid: answers[key] for sid, key in keys.items()}
    return {"found": found, "json": {sid: outcome_service.outcome_json(item) for sid, item in found.items()}}
