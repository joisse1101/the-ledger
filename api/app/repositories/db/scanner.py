"""Disk scanning: the only code that reads ~/.claude.json and ~/.claude/projects/*/*.jsonl."""

from __future__ import annotations

import posixpath
import re
from collections import Counter
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, NamedTuple, Optional

import json

from app.core import headless
from app.core.worktrees import BUILT_IN_FOLDER, parse_placement
from app.repositories import settings_store
from app.repositories.db import history, links, paths


# ---------------------------------------------------------------------------
# Disk scanning - the only code in this app that reads ~/.claude.json and
# ~/.claude/projects/*/*.jsonl.
# ---------------------------------------------------------------------------


def _parse_epoch_ms(value: Any) -> Optional[datetime]:
    if not isinstance(value, (int, float)):
        return None
    return datetime.fromtimestamp(value / 1000)


def scan_projects() -> list[dict[str, Any]]:
    path = paths.config_path()
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []

    worktree_folders = settings_store.load_worktree_folders()
    scratch_folders = settings_store.load_scratch_folders()
    rows = []
    for project_path, project_info in data.get("projects", {}).items():
        # Claude Code records each worktree or scratch directory as a project of its own; the sessions
        # already count toward the repo, so listing it too would duplicate it.
        if parse_placement(project_path, worktree_folders, scratch_folders) is not None:
            continue
        rows.append(
            {
                "path": project_path,
                "trust_accepted": bool(project_info.get("hasTrustDialogAccepted", False)),
                "last_session_id": project_info.get("lastSessionId"),
                "last_version": project_info.get("lastVersionBase", ""),
                "last_cost": project_info.get("lastCost"),
                "last_start_time": _parse_epoch_ms(project_info.get("lastStartTime")),
                "last_duration_ms": project_info.get("lastDuration"),
                "lines_added": project_info.get("lastLinesAdded"),
                "lines_removed": project_info.get("lastLinesRemoved"),
                "mcp_servers": sorted(project_info.get("mcpServers", {}).keys()),
            }
        )
    return rows


class _ModelPrice(NamedTuple):
    """Dollars per 1M tokens."""

    input: float
    output: float
    cache_read: float


_MODEL_PRICING: dict[str, _ModelPrice] = {
    "claude-fable-5-2": _ModelPrice(8.00, 40.00, 0.20),
    "claude-fable-5-1": _ModelPrice(10.00, 50.00, 0.25),
    "claude-mythos-5-1": _ModelPrice(10.00, 50.00, 0.25),
    "claude-fable-5": _ModelPrice(10.00, 50.00, 1.00),
    "claude-opus-5-6": _ModelPrice(4.00, 20.00, 0.20),
    "claude-opus-5-5": _ModelPrice(4.00, 20.00, 0.20),
    "claude-opus-5": _ModelPrice(5.00, 25.00, 0.50),
    "claude-opus-4-8": _ModelPrice(5.00, 25.00, 0.50),
    "claude-opus-4-7": _ModelPrice(5.00, 25.00, 0.50),
    "claude-opus-4-6": _ModelPrice(5.00, 25.00, 0.50),
    "claude-sonnet-5-6": _ModelPrice(2.00, 10.00, 0.10),
    "claude-sonnet-5-5": _ModelPrice(2.00, 10.00, 0.10),
    "claude-sonnet-5": _ModelPrice(2.00, 10.00, 0.20),
    "claude-sonnet-4-6": _ModelPrice(3.00, 15.00, 0.30),
    "claude-haiku-4-5": _ModelPrice(1.00, 5.00, 0.10),
    # Prompts over 100K tokens cost $0.50 / $2.50 on this model; that tier is not modelled.
    "claude-haiku-5-5": _ModelPrice(0.10, 0.50, 0.01),
}

# Prompt-cache write multipliers, applied to a model's input price.
_CACHE_WRITE_5M_MULTIPLIER = 1.25
_CACHE_WRITE_1H_MULTIPLIER = 2.0


# Claude Code writes this model name on a response it produced locally (an API-error
# notice, say): no model call, so nothing to price and no model to name as unpriced.
_PLACEHOLDER_MODEL = "<synthetic>"


def _is_real_model(model: Any) -> bool:
    """True when `model` names a model that was actually called (not empty, not a placeholder)."""
    return bool(model) and model != _PLACEHOLDER_MODEL


def _message_cost(model: str, usage: dict[str, Any]) -> Optional[float]:
    """Dollar cost of one API response, or None if the model has no pricing entry."""
    pricing = _MODEL_PRICING.get(model)
    if pricing is None:
        return None

    cache_creation = usage.get("cache_creation") or {}
    write_5m = cache_creation.get("ephemeral_5m_input_tokens")
    write_1h = cache_creation.get("ephemeral_1h_input_tokens")
    if write_5m is None and write_1h is None:
        # No per-tier breakdown; cache_creation_input_tokens defaults to the 5m tier.
        write_5m = usage.get("cache_creation_input_tokens", 0) or 0
        write_1h = 0

    return (
        (usage.get("input_tokens", 0) or 0) * pricing.input
        + (usage.get("output_tokens", 0) or 0) * pricing.output
        + (usage.get("cache_read_input_tokens", 0) or 0) * pricing.cache_read
        + (write_5m or 0) * pricing.input * _CACHE_WRITE_5M_MULTIPLIER
        + (write_1h or 0) * pricing.input * _CACHE_WRITE_1H_MULTIPLIER
    ) / 1_000_000


def parse_iso_timestamp(value: Any) -> Optional[datetime]:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


# Wrapper tags Claude Code (or this app's own injected context) inserts
# around a user turn - e.g. a bare slash command's expansion, or the
# system-reminder blob repeated at the top of most turns. None of these are
# something the user actually typed, so they're stripped before a message is
# considered as a "first prompt" recap fallback.
_WRAPPER_TAG_RE = re.compile(
    r"<(system-reminder|command-name|command-message|command-args|"
    r"local-command-stdout|local-command-caveat)>.*?</\1>",
    re.DOTALL,
)


def _extract_text(content: Any) -> Optional[str]:
    """Plain text from a message's `content` (a string, or a list of blocks) - text
    blocks only, tool_use/tool_result/image blocks are ignored."""
    if isinstance(content, str):
        return content.strip() or None
    if isinstance(content, list):
        parts = [
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        ]
        joined = "\n\n".join(part for part in parts if part)
        return joined.strip() or None
    return None


# OpenSpec is driven by `/opsx:*` slash commands, or by the `openspec-*` / `opsx:*` skills (which the
# model can also call itself through the Skill tool).
_OPENSPEC_COMMAND_RE = re.compile(r"<command-name>\s*/(?:opsx:|openspec-)")


def _calls_openspec_skill(content: Any) -> bool:
    if not isinstance(content, list):
        return False
    for block in content:
        if isinstance(block, dict) and block.get("type") == "tool_use" and block.get("name") == "Skill":
            skill = (block.get("input") or {}).get("skill")
            if isinstance(skill, str) and skill.startswith(("openspec-", "opsx:")):
                return True
    return False


def _clean_wrapper_tags(text: str) -> Optional[str]:
    cleaned = _WRAPPER_TAG_RE.sub("", text).strip()
    return cleaned or None


_FENCED_CODE_RE = re.compile(
    r"^[ \t]{0,3}(?P<fence>`{3,}|~{3,})[^\n]*\n.*?^[ \t]{0,3}(?P=fence)[ \t]*$",
    re.MULTILINE | re.DOTALL,
)
_INLINE_CODE_RE = re.compile(
    r"(?P<ticks>`+)(?!`)(?:(?!(?P=ticks)).)*?(?P=ticks)"
)
_BOLD_RE = re.compile(r"(?<![\\\w])(\*\*|__)(?=\S)(.*?)(?<=\S)\1(?!\w)")
_ASTERISK_ITALIC_RE = re.compile(r"(?<![\\\w*])\*(?=\S)(.*?)(?<=\S)\*(?![\w*])")
_UNDERSCORE_ITALIC_RE = re.compile(r"(?<![\\\w_])_(?=\S)(.*?)(?<=\S)_(?![\w_])")
_ATX_HEADING_RE = re.compile(r"^[ \t]{0,3}#{1,6}(?:[ \t]+|$)")
_CLOSING_HEADING_HASHES_RE = re.compile(r"(?:[ \t]+#+)[ \t]*$")
_SETEXT_HEADING_RE = re.compile(r"^[ \t]{0,3}(?:=+|-+)[ \t]*$")


def _strip_prose_markdown(text: str) -> str:
    """Remove presentation-only Markdown from text outside code spans."""
    lines = text.splitlines()
    stripped_lines: list[str] = []
    for index, line in enumerate(lines):
        # Setext headings are a text line followed by === or ---.  Keep the
        # text itself, but drop its underline so it cannot render as a header.
        if (
            _SETEXT_HEADING_RE.match(line)
            and index > 0
            and lines[index - 1].strip()
        ):
            continue

        line = _ATX_HEADING_RE.sub("", line)
        line = _CLOSING_HEADING_HASHES_RE.sub("", line)
        stripped_lines.append(line)

    prose = "\n".join(stripped_lines)
    # Re-run each pattern so nested emphasis such as ***important*** is fully
    # unwrapped.  Delimiter checks intentionally leave ordinary symbols (for
    # example multiplication operators and identifier underscores) untouched.
    previous = None
    while prose != previous:
        previous = prose
        prose = _BOLD_RE.sub(r"\2", prose)
        prose = _ASTERISK_ITALIC_RE.sub(r"\1", prose)
        prose = _UNDERSCORE_ITALIC_RE.sub(r"\1", prose)
    return prose


def _normalize_snippet(text: str, max_len: int = 600) -> str:
    """Create a compact Markdown snippet without prose emphasis or headings.

    Code is protected before prose is normalized, so its delimiters, whitespace,
    symbols, and emoji are retained exactly as authored.
    """
    code_parts: list[tuple[str, bool]] = []

    def protect_fenced_code(match: re.Match[str]) -> str:
        code_parts.append((match.group(0), True))
        return f" \ue000{len(code_parts) - 1}\ue001 "

    protected = _FENCED_CODE_RE.sub(protect_fenced_code, text)

    def protect_inline_code(match: re.Match[str]) -> str:
        code_parts.append((match.group(0), False))
        return f"\ue000{len(code_parts) - 1}\ue001"

    protected = _INLINE_CODE_RE.sub(protect_inline_code, protected)
    collapsed = " ".join(_strip_prose_markdown(protected).split())

    for index, (code, is_fenced) in enumerate(code_parts):
        placeholder = f"\ue000{index}\ue001"
        replacement = f"\n\n{code}\n\n" if is_fenced else code
        collapsed = collapsed.replace(placeholder, replacement)

    normalized = re.sub(r" *\n\n *", "\n\n", collapsed)
    normalized = re.sub(r"\n{3,}", "\n\n", normalized).strip()
    if len(normalized) > max_len:
        return normalized[: max_len].rstrip() + "…"
    return normalized


def _context_tokens(entry: dict[str, Any]) -> Optional[int]:
    """Context size at one assistant line: `input + cache_read + cache_creation` tokens.

    None for lines that aren't a real main-thread response - sidechains, `<synthetic>`
    API-error placeholders, missing usage/id, or zero usage. Must stay in step with
    `parsing.scan`, so a finished session's stored value is the same number the
    Live table's gauge showed for it.
    """
    message = entry.get("message")
    if entry.get("type") != "assistant" or entry.get("isSidechain") or not isinstance(message, dict):
        return None
    usage = message.get("usage")
    if (
        message.get("model") == _PLACEHOLDER_MODEL
        or not isinstance(usage, dict)
        or not isinstance(message.get("id"), str)
    ):
        return None
    total = sum(
        value if isinstance(value, int) and not isinstance(value, bool) else 0
        for value in (
            usage.get("input_tokens"),
            usage.get("cache_read_input_tokens"),
            usage.get("cache_creation_input_tokens"),
        )
    )
    return total or None


def _is_message(entry: dict[str, Any]) -> bool:
    return entry.get("type") in ("user", "assistant") and not entry.get("isMeta")


def count_messages(path: Path) -> Optional[int]:
    """The messages in one transcript file now, counted as the snapshot counts them; None when the file cannot
    be read."""
    count = 0
    try:
        with path.open("r", encoding="utf-8") as f:
            for line in f:
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if _is_message(entry):
                    count += 1
    except (OSError, UnicodeDecodeError):
        return None
    return count


# Claude Code's file-editing tools, each with the input field that names the file. `MultiEdit` is no longer in
# its tool list, but older transcripts hold it.
_EDIT_TOOL_FIELDS = {"Edit": "file_path", "Write": "file_path", "MultiEdit": "file_path", "NotebookEdit": "notebook_path"}

# An edited file (as the tool call named it) -> the time of its last edit; None when no line had a time.
_Edits = dict[str, Optional[datetime]]


def _add_edit(edits: _Edits, file: str, at: Optional[datetime]) -> None:
    last = edits.get(file)
    edits[file] = at if last is None or (at is not None and at > last) else last


class _EditTracker:
    """The files one transcript edited. A call counts only once its result arrives, in a later user line, and is
    no error (a failed or refused call is one)."""

    def __init__(self) -> None:
        self.edits: _Edits = {}
        self._open: dict[str, tuple[str, Optional[datetime]]] = {}  # tool_use id -> (file, time of the call)

    def see(self, entry: dict[str, Any], at: Optional[datetime]) -> None:
        # Runs on every line of every transcript, so it leaves as early as it can.
        kind = entry.get("type")
        if kind != "assistant" and not (kind == "user" and self._open):
            return
        message = entry.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, list):
            return
        for block in content:
            if not isinstance(block, dict):
                continue
            if kind == "assistant":
                if block.get("type") == "tool_use":
                    self._open_call(block, at)
            elif block.get("type") == "tool_result" and isinstance(block.get("tool_use_id"), str):
                call = self._open.pop(block["tool_use_id"], None)
                if call is not None and block.get("is_error") is not True:
                    _add_edit(self.edits, *call)

    def _open_call(self, block: dict[str, Any], at: Optional[datetime]) -> None:
        name = block.get("name")
        field = _EDIT_TOOL_FIELDS.get(name) if isinstance(name, str) else None
        if field is None or not isinstance(block.get("id"), str):
            return
        tool_input = block.get("input")
        file = tool_input.get(field) if isinstance(tool_input, dict) else None
        if isinstance(file, str) and file:
            self._open[block["id"]] = (file, at)


# Sessions of one repo edit the same files over and over, so both the reader and its answers are kept.
@lru_cache(maxsize=256)
def _repo_path_reader(root: str, worktree_folders: tuple[str, ...], claude_dir: str) -> Callable[[str], Optional[str]]:
    """Turns an edited file into its path inside the repo at `root`, with "/", so the main checkout and each
    worktree give the same one; None for a file outside the repo or in Claude Code's own folder. A Windows path
    (drive letter or share) is compared without letter case."""
    windows = root[1:2] == ":" or root.startswith(("//", "\\\\"))

    def parts(path: str) -> list[str]:
        return posixpath.normpath(path.replace("\\", "/")).rstrip("/").split("/")

    def keys(segments: list[str]) -> list[str]:
        return [segment.casefold() for segment in segments] if windows else segments

    root_keys, claude_keys = keys(parts(root)), keys(parts(claude_dir))
    # Longest first, as `parse_worktree` matches them.
    worktrees = [keys(folder.split("/")) for folder in sorted({BUILT_IN_FOLDER, *worktree_folders}, key=len, reverse=True)]

    @lru_cache(maxsize=4096)
    def read(file: str) -> Optional[str]:
        segments = parts(file)
        found = keys(segments)
        if found[: len(claude_keys)] == claude_keys or found[: len(root_keys)] != root_keys:
            return None
        start = len(root_keys)
        for folder in worktrees:
            # `<folder>/<name>/<file>`: the worktree's own copy of the repo starts after its name.
            after = start + len(folder) + 1
            if len(found) > after and found[start : after - 1] == folder:
                start = after
                break
        return "/".join(segments[start:]) or None

    return read


def _utc_text(at: Optional[datetime]) -> Optional[str]:
    if at is None:
        return None
    return (at if at.tzinfo else at.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).isoformat()


def _edited_files(edits: _Edits, root: str, worktree_folders: tuple[str, ...], claude_dir: str) -> list[dict[str, Any]]:
    """The `{path, last_edited_at}` records of `edits`, one per file inside the repo at `root`."""
    if not root or not edits:
        return []
    read = _repo_path_reader(root, worktree_folders, claude_dir)
    windows = root[1:2] == ":" or root.startswith(("//", "\\\\"))
    found: dict[str, tuple[str, _Edits]] = {}  # comparison key -> (spelling, its latest time)
    for file, at in edits.items():
        path = read(file)
        if path is None:
            continue
        _, times = found.setdefault(path.casefold() if windows else path, (path, {}))
        _add_edit(times, "", at)
    return [{"path": path, "last_edited_at": _utc_text(times[""])} for path, times in found.values()]


def _scan_transcript_file(
    path: Path,
    project_by_folder: dict[str, str],
    worktree_folders: tuple[str, ...] = (),
    scratch_folders: tuple[str, ...] = (),
) -> Optional[dict[str, Any]]:
    session_id = path.stem
    cwd = ""
    first_cwd = ""
    visited_cwds: dict[str, None] = {}  # each distinct cwd once, in the order first seen
    version = ""
    git_branch = ""
    started_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    message_count = 0
    cost = 0.0
    cost_state_total: Optional[float] = None
    cost_state_has_unknown = False
    cost_state_model_usage: object = None
    unpriced_models: set[str] = set()
    model_turns: Counter[str] = Counter()
    used_openspec = False
    context: Optional[int] = None
    seen_message_ids: set[str] = set()
    ai_title: Optional[str] = None
    last_assistant_text: Optional[str] = None
    first_user_text: Optional[str] = None
    tracker = _EditTracker()

    try:
        with path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue

                timestamp = parse_iso_timestamp(entry.get("timestamp"))
                if timestamp is not None:
                    if started_at is None or timestamp < started_at:
                        started_at = timestamp
                    if updated_at is None or timestamp > updated_at:
                        updated_at = timestamp

                cwd = entry.get("cwd", cwd)
                first_cwd = first_cwd or cwd
                if cwd:
                    visited_cwds[cwd] = None
                version = entry.get("version", version)
                git_branch = entry.get("gitBranch", git_branch)
                session_id = entry.get("sessionId", session_id)

                if _is_message(entry):
                    message_count += 1

                tracker.see(entry, timestamp)

                if entry.get("type") == "ai-title":
                    ai_title = entry.get("aiTitle") or ai_title

                if entry.get("type") == "cost-state":
                    # No timestamp on these lines; the file is append-ordered, so the
                    # last one encountered during this single pass is the most recent.
                    total = entry.get("totalCostUSD")
                    if isinstance(total, (int, float)):
                        cost_state_total = float(total)
                        cost_state_has_unknown = bool(entry.get("hasUnknownModelCost", False))
                        cost_state_model_usage = entry.get("modelUsage")

                turn_context = _context_tokens(entry)
                if turn_context is not None:
                    context = turn_context

                message = entry.get("message")
                if entry.get("type") == "assistant" and isinstance(message, dict):
                    message_id = message.get("id")
                    # A multi-block assistant turn repeats the same usage on
                    # every line it spans - count each response's usage once.
                    if message_id and message_id not in seen_message_ids:
                        seen_message_ids.add(message_id)
                        usage = message.get("usage")
                        model = message.get("model")
                        if _is_real_model(model):
                            if not entry.get("isSidechain"):
                                model_turns[model] += 1
                            if isinstance(usage, dict):
                                turn_cost = _message_cost(model, usage)
                                if turn_cost is not None:
                                    cost += turn_cost
                                else:
                                    unpriced_models.add(model)

                    text = _extract_text(message.get("content"))
                    if text:
                        last_assistant_text = text
                    if not used_openspec and _calls_openspec_skill(message.get("content")):
                        used_openspec = True

                if (
                    entry.get("type") == "user"
                    and not used_openspec
                    and isinstance(message, dict)
                ):
                    # A slash command is recorded as a user line wrapping `<command-name>`
                    # (isMeta is false on it).
                    command_text = _extract_text(message.get("content"))
                    if command_text and _OPENSPEC_COMMAND_RE.search(command_text):
                        used_openspec = True

                if (
                    entry.get("type") == "user"
                    and not entry.get("isMeta")
                    and first_user_text is None
                    and isinstance(message, dict)
                ):
                    text = _extract_text(message.get("content"))
                    if text:
                        cleaned = _clean_wrapper_tags(text)
                        if cleaned:
                            first_user_text = cleaned
    except OSError:
        return None

    # Prefer Claude Code's own cumulative, Anthropic-priced, subagent-inclusive
    # tracker over this file's per-message recompute - the latter is kept only
    # as a fallback estimate for a transcript with no clean cost-state line
    # (still in progress, predates cost-state, or flags an unpriced model itself). A zero total
    # with no per-model usage is a placeholder written before any spend was tracked, not a
    # running total, so it is not trusted; the last line decides, as a placeholder after a real
    # total means a new process started from zero.
    cost_state_is_placeholder = cost_state_total == 0 and not cost_state_model_usage
    if (
        cost_state_total is not None
        and not cost_state_has_unknown
        and not cost_state_is_placeholder
    ):
        cost, cost_source = cost_state_total, "exact"
        cost_state_flagged = False
    else:
        cost_source = "estimated"
        # True only when a cost-state line was found and it flagged the gap itself (as opposed
        # to no cost-state line existing at all - a session still in progress, or one from a
        # build too old to write one) - lets the frontend say which of those two applies.
        cost_state_flagged = cost_state_total is not None and cost_state_has_unknown

    # Claude Code's own auto-generated session title, the last thing the
    # assistant said (a recap, a wrap-up summary, a follow-up question -
    # whatever it naturally is), and the first thing the user actually
    # typed - stored separately rather than collapsed into one fallback
    # chain, so callers can show whichever of these fit their context.
    title = _normalize_snippet(ai_title) if ai_title else ""
    last_message = _normalize_snippet(last_assistant_text) if last_assistant_text else ""
    first_prompt = _normalize_snippet(first_user_text) if first_user_text else ""

    # A session can `cd` partway through, leaving `cwd` pointing below the
    # real project root - trust the on-disk parent folder's project match
    # first, and only fall back to a cwd/folder-derived guess.
    project = project_by_folder.get(path.parent.name) or (
        Path(cwd).name if cwd else path.parent.name
    )

    # A worktree or scratch session belongs to the repo it was split from. It is detected from where
    # the session started (a path match only, so the folder need not exist), and a later `cd` out of
    # (or within) the run doesn't change it.
    placement = parse_placement(first_cwd, worktree_folders, scratch_folders)
    if placement is not None:
        project = Path(placement.repo_root).name
    placed = placement.name if placement else ""
    is_scratch = placement is not None and placement.kind == "scratch"

    # `claude --resume` looks in the folder the transcript is filed under, which is not always the
    # first cwd in the file, so take the first visited folder that matches it.
    found_folders = (paths.started_in_folder(path, visited) for visited in visited_cwds)
    start_folder = next((folder for folder in found_folders if folder), "")

    return {
        "session_id": session_id,
        "path": path,
        "cwd": cwd,
        "version": version,
        "git_branch": git_branch,
        "started_at": started_at,
        "updated_at": updated_at,
        "message_count": message_count,
        "cost": cost,
        "cost_source": cost_source,
        "unpriced_models": sorted(unpriced_models),
        "cost_state_flagged": cost_state_flagged,
        # The model with the most main-thread responses; ties go to the one seen first.
        "model": model_turns.most_common(1)[0][0] if model_turns else "",
        "used_openspec": used_openspec,
        "context": context,
        "project": project,
        "worktree": "" if is_scratch else placed,
        "scratch": placed if is_scratch else "",
        "start_folder": start_folder,
        "title": title,
        "last_message": last_message,
        "first_prompt": first_prompt,
        # Not stored as they are: `scan_transcripts` turns them into `edited_files`. The root is the repo's
        # for a worktree or scratch run, otherwise the folder the session started in.
        "edits": tracker.edits,
        "edit_root": placement.repo_root if placement else start_folder or first_cwd,
    }


@dataclass(frozen=True)
class _SubagentFile:
    """What one subagent transcript (and its side file) holds."""

    record: dict[str, Any]
    started_tool_use_ids: frozenset[str]  # `Agent` tool calls made inside this transcript
    parent_tool_use_id: str  # the `Agent` tool call that started this subagent
    edits: _Edits


_UNKNOWN_AGENT_TYPE = "unknown"

# path -> ((size, mtime_ns), parsed file). A refresh re-reads only subagent files that changed.
_subagent_cache: dict[str, tuple[tuple[int, int], _SubagentFile]] = {}


def _agent_tool_use_ids(content: Any) -> set[str]:
    if not isinstance(content, list):
        return set()
    return {
        block["id"]
        for block in content
        if isinstance(block, dict)
        and block.get("type") == "tool_use"
        and block.get("name") == "Agent"
        and isinstance(block.get("id"), str)
    }


def _read_agent_meta(path: Path) -> dict[str, Any]:
    """The `agent-<id>.meta.json` beside a subagent transcript, or {} when missing or unreadable."""
    meta_path = path.with_name(path.name.removesuffix(".jsonl") + ".meta.json")
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return meta if isinstance(meta, dict) else {}


def _parse_subagent_file(path: Path) -> Optional[_SubagentFile]:
    """Parse one subagent transcript; None when it is unreadable or holds no JSON line."""
    started_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    message_count = 0
    cost = 0.0
    unpriced_models: set[str] = set()
    model_turns: Counter[str] = Counter()
    seen_message_ids: set[str] = set()
    started_tool_use_ids: set[str] = set()
    parsed_any = False
    tracker = _EditTracker()

    try:
        with path.open("r", encoding="utf-8") as f:
            for line in f:
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(entry, dict):
                    continue
                parsed_any = True

                timestamp = parse_iso_timestamp(entry.get("timestamp"))
                if timestamp is not None:
                    started_at = timestamp if started_at is None else min(started_at, timestamp)
                    updated_at = timestamp if updated_at is None else max(updated_at, timestamp)

                if entry.get("type") in ("user", "assistant") and not entry.get("isMeta"):
                    message_count += 1

                tracker.see(entry, timestamp)

                message = entry.get("message")
                if entry.get("type") != "assistant" or not isinstance(message, dict):
                    continue
                started_tool_use_ids |= _agent_tool_use_ids(message.get("content"))
                message_id = message.get("id")
                if not message_id or message_id in seen_message_ids:
                    continue
                seen_message_ids.add(message_id)
                model = message.get("model")
                if not _is_real_model(model):
                    continue
                model_turns[model] += 1
                usage = message.get("usage")
                if isinstance(usage, dict):
                    turn_cost = _message_cost(model, usage)
                    if turn_cost is None:
                        unpriced_models.add(model)
                    else:
                        cost += turn_cost
    except (OSError, UnicodeDecodeError):
        return None
    if not parsed_any:
        return None

    meta = _read_agent_meta(path)
    meta_model = meta.get("model")
    turn_model = model_turns.most_common(1)[0][0] if model_turns else ""
    spawn_depth = meta.get("spawnDepth")
    record = {
        "session_id": path.parent.parent.name,
        "agent_id": path.stem.removeprefix("agent-"),
        "parent_agent_id": None,
        "agent_type": meta.get("agentType") or _UNKNOWN_AGENT_TYPE,
        "description": meta.get("description") or "",
        "model": meta_model if isinstance(meta_model, str) and meta_model else turn_model,
        "started_at": started_at,
        "updated_at": updated_at,
        "message_count": message_count,
        "cost": cost,
        "unpriced_models": sorted(unpriced_models),
        "depth": spawn_depth if isinstance(spawn_depth, int) else None,
    }
    parent_tool_use_id = meta.get("toolUseId")
    return _SubagentFile(
        record=record,
        started_tool_use_ids=frozenset(started_tool_use_ids),
        parent_tool_use_id=parent_tool_use_id if isinstance(parent_tool_use_id, str) else "",
        edits=tracker.edits,
    )


def _scan_subagent_file(path: Path) -> Optional[_SubagentFile]:
    try:
        stat = path.stat()
    except OSError:
        return None
    key = (stat.st_size, stat.st_mtime_ns)
    cached = _subagent_cache.get(str(path))
    if cached is not None and cached[0] == key:
        return cached[1]
    parsed = _parse_subagent_file(path)
    if parsed is not None:
        _subagent_cache[str(path)] = (key, parsed)
    return parsed


def _place_subagents(files: list[_SubagentFile]) -> None:
    """Set each record's `parent_agent_id` to the subagent whose file holds its starting call.

    A subagent whose call is in the main thread, or in no file, keeps no parent subagent. A link
    that would make a subagent its own ancestor is dropped.
    """
    starter_of: dict[str, str] = {}
    for file in files:
        for tool_use_id in file.started_tool_use_ids:
            starter_of[tool_use_id] = file.record["agent_id"]
    parents: dict[str, str] = {}
    for file in files:
        parent = starter_of.get(file.parent_tool_use_id)
        agent_id = file.record["agent_id"]
        if parent is None or parent == agent_id:
            continue
        ancestor = parent
        while ancestor in parents and ancestor != agent_id:
            ancestor = parents[ancestor]
        if ancestor != agent_id:
            parents[agent_id] = parent
    for file in files:
        file.record["parent_agent_id"] = parents.get(file.record["agent_id"])


def scan_subagents(directory: Path) -> dict[str, list[dict[str, Any]]]:
    """Subagent records under `directory`, keyed by the session whose folder holds them."""
    files_by_session: dict[str, list[_SubagentFile]] = {}
    seen_paths: set[str] = set()
    for path in sorted(directory.glob("*/*/subagents/agent-*.jsonl")):
        file = _scan_subagent_file(path)
        if file is None:
            continue
        seen_paths.add(str(path))
        # The cache hands back the same object each time, so place on a copy of the record.
        copy = replace(file, record=dict(file.record, edits=file.edits))
        files_by_session.setdefault(copy.record["session_id"], []).append(copy)
    for stale in set(_subagent_cache) - seen_paths:
        del _subagent_cache[stale]

    records_by_session: dict[str, list[dict[str, Any]]] = {}
    for session_id, files in files_by_session.items():
        _place_subagents(files)
        records_by_session[session_id] = [file.record for file in files]
    return records_by_session


def _add_subagent_spend(row: dict[str, Any], subagents: list[dict[str, Any]]) -> None:
    """Attach `subagents` to a session row; an estimated cost also counts their spend.

    An exact cost comes from Claude Code's own tracker, which already includes subagents.
    """
    row["subagents"] = subagents
    if row["cost_source"] != "estimated":
        return
    row["cost"] += sum(agent["cost"] for agent in subagents)
    row["unpriced_models"] = sorted(
        set(row["unpriced_models"]).union(*(agent["unpriced_models"] for agent in subagents))
    )


def scan_transcripts(project_by_folder: dict[str, str]) -> list[dict[str, Any]]:
    directory = paths.projects_dir()
    if not directory.is_dir():
        return []
    worktree_folders = settings_store.load_worktree_folders()
    scratch_folders = settings_store.load_scratch_folders()
    rows_by_session: dict[str, dict[str, Any]] = {}
    edits_by_session: dict[str, _Edits] = {}
    for path in directory.glob("*/*.jsonl"):
        row = _scan_transcript_file(path, project_by_folder, worktree_folders, scratch_folders)
        if row is None or headless.is_headless_cwd(row["cwd"]):
            continue
        # The session id comes from inside the file, so two files (a resumed or copied session) can
        # carry the same one. The snapshot keeps one row per id: the most recently updated file.
        kept = rows_by_session.get(row["session_id"])
        if kept is None or _is_newer(row, kept):
            rows_by_session[row["session_id"]] = row
        # The edits of every file of the session count, whichever one gives its row.
        for file, at in row.pop("edits").items():
            _add_edit(edits_by_session.setdefault(row["session_id"], {}), file, at)
    subagents_by_session = scan_subagents(directory)
    claude_dir = str(paths.claude_dir())
    for session_id, row in rows_by_session.items():
        subagents = subagents_by_session.get(session_id, [])
        edits = edits_by_session.get(session_id, {})
        for agent in subagents:
            for file, at in agent.pop("edits").items():
                _add_edit(edits, file, at)
        row["edited_files"] = _edited_files(edits, row.pop("edit_root"), worktree_folders, claude_dir)
        _add_subagent_spend(row, subagents)
    _add_parent_ids(rows_by_session)
    return list(rows_by_session.values())


def _add_parent_ids(rows_by_session: dict[str, dict[str, Any]]) -> None:
    """Set each row's `parent_session_id` from the links file; None when it has no usable link.

    A parent counts as present when either the scan or `history.db` holds it, so a parent pruned
    from disk keeps its children. `history.db` is opened only when a parent is not in the scan.
    """
    parent_of = links.read_links()
    known_ids: set[str] = set(rows_by_session)
    if any(parent not in known_ids for parent in parent_of.values()):
        known_ids |= history.history_session_ids()
    parents = links.resolve_parents(parent_of, known_ids)
    for session_id, row in rows_by_session.items():
        row["parent_session_id"] = parents.get(session_id)


def _is_newer(row: dict[str, Any], than: dict[str, Any]) -> bool:
    if row["updated_at"] is None:
        return False
    return than["updated_at"] is None or row["updated_at"] > than["updated_at"]
