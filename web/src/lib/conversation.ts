// The conversation a portal session shows: its saved history and its live events turned into one
// list of entries, then into what the page draws (entries, date breaks, tool cards). Pure functions.

import type { SdkMessage, TerminalHistoryEntry } from "../api/types";

export type EntryRole = "user" | "assistant";
export type EntryKind = "text" | "thinking" | "tool_use" | "tool_result" | "unsupported" | "cleared";

/** One piece of the conversation, before tool calls and their results are paired. */
export interface RawEntry {
  /** Unique in the list; stable while older history is added in front. */
  key: string;
  /** The transcript entry or SDK message it came from; history and live events are merged by it. */
  uuid: string | null;
  role: EntryRole;
  kind: EntryKind;
  timestamp: string | null;
  /** Text, thinking, a tool result's output, or the kind of an unsupported message. */
  text: string;
  name: string;
  /** A tool call's input as JSON text. */
  input: string;
  toolId: string | null;
  isError: boolean;
  truncated: boolean;
  /** Only on a message this page sent: the id it went out under (the host's acknowledgement names it). */
  messageId?: string;
  /** Only on a message this page sent: the uuids of the saved messages already on the page when it was
   *  sent. None of them can be its saved copy, whatever the clocks say. */
  savedBefore?: ReadonlySet<string>;
  /** Only on a message this page sent: whether the host has said it accepted it. */
  delivery?: Delivery;
  /** Only on a failed message: the reason the host gave, when it named this message in an error. */
  failure?: string;
}

/** `pending` until the host acknowledges; `failed` when it could not be confirmed; `sent` once acknowledged. */
export type Delivery = "pending" | "sent" | "failed";

export interface ToolResult {
  text: string;
  isError: boolean;
  truncated: boolean;
}

export type DisplayEntry =
  | {
      type: "text";
      key: string;
      role: EntryRole;
      time: string;
      text: string;
      messageId?: string;
      delivery?: Delivery;
      failure?: string;
    }
  | { type: "thinking"; key: string; time: string; text: string }
  | {
      type: "tool";
      key: string;
      time: string;
      name: string;
      /** The id the SDK gave the call; null in saved history, which carries none. */
      toolId: string | null;
      summary: string;
      input: string;
      result: ToolResult | null;
      defaultOpen: boolean;
    }
  | { type: "unsupported"; key: string; time: string; label: string }
  | { type: "cleared"; key: string; time: string };

export type TimelineItem = { type: "date"; key: string; label: string } | { type: "entry"; entry: DisplayEntry };

/** Messages that are session bookkeeping, not conversation. */
const SILENT_KINDS: ReadonlySet<string> = new Set([
  "SystemMessage",
  "ResultMessage",
  "ConversationResetMessage",
  "RateLimitEvent",
  "StreamEvent",
  "TaskStartedMessage",
  "TaskProgressMessage",
  "TaskNotificationMessage",
  "TaskUpdatedMessage",
  "MirrorErrorMessage",
  "HookEventMessage",
]);
const SHELL_TOOL = "Bash";
/** Input fields that name what a tool works on, in the order they are tried. */
const MAIN_ARGUMENTS = ["command", "file_path", "path", "pattern", "url", "query", "description"];

function blank(key: string, role: EntryRole, kind: EntryKind, timestamp: string | null): RawEntry {
  return { key, uuid: null, role, kind, timestamp, text: "", name: "", input: "", toolId: null, isError: false, truncated: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** A tool result's content is text or a list of blocks whose text is joined. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (isRecord(block) ? textOf(block.text) : ""))
    .filter((part) => part !== "")
    .join("\n");
}

function entryFromBlock(block: unknown, role: EntryRole, key: string, uuid: string | null, timestamp: string): RawEntry {
  const entry = { ...blank(key, role, "unsupported", timestamp), uuid };
  if (!isRecord(block)) return { ...entry, text: "content" };
  if (typeof block.text === "string") return { ...entry, kind: "text", text: block.text };
  if (typeof block.thinking === "string") return { ...entry, kind: "thinking", text: block.thinking };
  if (typeof block.name === "string" && typeof block.id === "string") {
    return { ...entry, kind: "tool_use", name: block.name, toolId: block.id, input: JSON.stringify(block.input ?? {}, null, 2) };
  }
  if (typeof block.tool_use_id === "string") {
    return { ...entry, kind: "tool_result", toolId: block.tool_use_id, text: resultText(block.content), isError: block.is_error === true };
  }
  return { ...entry, text: "content" };
}

/** The entries one live event adds. The SDK gives no time, so `receivedAt` (an ISO time) stands in. */
export function entriesFromEvent(seq: number, message: SdkMessage, receivedAt: string): RawEntry[] {
  if (SILENT_KINDS.has(message.kind)) return [];
  const role: EntryRole | null =
    message.kind === "AssistantMessage" ? "assistant" : message.kind === "UserMessage" ? "user" : null;
  const key = `live:${seq}`;
  if (role === null) return [{ ...blank(key, "assistant", "unsupported", receivedAt), text: message.kind }];
  const uuid = typeof message.uuid === "string" ? message.uuid : null;
  const content = message.content;
  const blocks: unknown[] = typeof content === "string" ? [{ text: content }] : Array.isArray(content) ? content : [];
  return blocks.map((block, index) => entryFromBlock(block, role, `${key}:${index}`, uuid, receivedAt));
}

/** The entries of one page of saved history. `pageId` keeps their keys apart from other pages'. */
export function entriesFromHistory(entries: TerminalHistoryEntry[], pageId: string): RawEntry[] {
  return entries.map((entry, index) => ({
    ...blank(`history:${pageId}:${index}`, entry.role, entry.kind, entry.timestamp ?? null),
    uuid: entry.uuid ?? null,
    text: entry.text ?? "",
    name: entry.name ?? "",
    input: entry.input ?? "",
    toolId: entry.tool_use_id ?? null,
    truncated: entry.truncated === true,
    isError: entry.is_error === true,
  }));
}

/** The saved time comes from the server's clock and the send time from the browser's, so a phone
 *  whose clock runs ahead would otherwise show a delivered message twice. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** True when `savedAt` is not before `sentAt`, allowing `CLOCK_SKEW_MS` of clock difference between
 *  the two; a time that cannot be read counts as not before. */
function notBefore(savedAt: string | null, sentAt: string | null): boolean {
  if (savedAt === null || sentAt === null) return true;
  const saved = new Date(savedAt).getTime();
  const sent = new Date(sentAt).getTime();
  return Number.isNaN(saved) || Number.isNaN(sent) || saved >= sent - CLOCK_SKEW_MS;
}

/** History first (oldest to newest), then live entries in arrival order. A live entry whose uuid
 *  history already holds is left out, so the saved copy is the one shown. A message this page sent
 *  is left out too once history holds a user message with the same text saved at or after the send
 *  time (less `CLOCK_SKEW_MS`, for clocks that differ), unless that saved message was already on the
 *  page when this one was sent; each saved message accounts for one local copy, so a message sent
 *  twice keeps its second copy. */
export function mergeEntries(history: RawEntry[], live: RawEntry[]): RawEntry[] {
  const saved = new Set(history.flatMap((entry) => (entry.uuid === null ? [] : [entry.uuid])));
  const unclaimed = history.filter((entry) => entry.role === "user" && entry.kind === "text");
  const keep = (entry: RawEntry): boolean => {
    if (entry.uuid !== null && saved.has(entry.uuid)) return false;
    if (entry.messageId === undefined) return true;
    const match = unclaimed.findIndex(
      (h) =>
        h.text === entry.text &&
        !(h.uuid !== null && entry.savedBefore?.has(h.uuid)) &&
        notBefore(h.timestamp, entry.timestamp),
    );
    if (match === -1) return true;
    unclaimed.splice(match, 1);
    return false;
  };
  return [...history, ...live.filter(keep)];
}

/** The tool's main argument: the first of the usual fields the input holds, else its first text. */
export function toolSummary(inputJson: string): string {
  let input: unknown;
  try {
    input = JSON.parse(inputJson);
  } catch {
    return "";
  }
  if (!isRecord(input)) return "";
  for (const field of MAIN_ARGUMENTS) {
    if (typeof input[field] === "string") return input[field];
  }
  const first = Object.values(input).find((value) => typeof value === "string");
  return typeof first === "string" ? first : "";
}

export function formatTime(timestamp: string | null): string {
  if (timestamp === null) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function dayKey(timestamp: string | null): string | null {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dateLabel(timestamp: string, now: Date): string {
  const date = new Date(timestamp);
  const day = date.toLocaleDateString([], { day: "numeric", month: "short" });
  if (dayKey(timestamp) === dayKey(now.toISOString())) return `Today, ${day}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

/** Pairs each tool call with its result: by tool id when there is one, else the oldest call still
 *  waiting (saved history carries no ids). Then adds a date break wherever the day changes. */
export function buildTimeline(entries: RawEntry[], now: Date = new Date()): TimelineItem[] {
  const display: DisplayEntry[] = [];
  const waiting: { id: string | null; index: number }[] = [];
  const keyDay = new Map<string, string | null>();
  for (const entry of entries) {
    const time = formatTime(entry.timestamp);
    keyDay.set(entry.key, entry.timestamp);
    if (entry.kind === "text") {
      display.push({
        type: "text", key: entry.key, role: entry.role, time, text: entry.text,
        messageId: entry.messageId, delivery: entry.delivery, failure: entry.failure,
      });
    } else if (entry.kind === "thinking") {
      display.push({ type: "thinking", key: entry.key, time, text: entry.text });
    } else if (entry.kind === "cleared") {
      display.push({ type: "cleared", key: entry.key, time });
    } else if (entry.kind === "unsupported") {
      display.push({ type: "unsupported", key: entry.key, time, label: entry.text });
    } else if (entry.kind === "tool_use") {
      waiting.push({ id: entry.toolId, index: display.length });
      display.push({
        type: "tool", key: entry.key, time, name: entry.name, toolId: entry.toolId, summary: toolSummary(entry.input),
        input: entry.input, result: null, defaultOpen: false,
      });
    } else {
      const result: ToolResult = { text: entry.text, isError: entry.isError, truncated: entry.truncated };
      const slot = waiting.findIndex((call) => entry.toolId === null || call.id === entry.toolId);
      const target = slot === -1 ? undefined : display[waiting.splice(slot, 1)[0].index];
      if (target?.type === "tool") {
        target.result = result;
        target.defaultOpen = target.name === SHELL_TOOL && result.isError;
      } else {
        display.push({
          type: "tool", key: entry.key, time, name: "Tool result", toolId: entry.toolId, summary: "", input: "",
          result, defaultOpen: result.isError,
        });
      }
    }
  }
  const items: TimelineItem[] = [];
  let lastDay: string | null = null;
  for (const entry of display) {
    const timestamp = keyDay.get(entry.key) ?? null;
    const day = dayKey(timestamp);
    if (day !== null && day !== lastDay && timestamp !== null) {
      items.push({ type: "date", key: `date:${entry.key}`, label: dateLabel(timestamp, now) });
      lastDay = day;
    }
    items.push({ type: "entry", entry });
  }
  return items;
}

/** One line of an edit card's diff. */
export interface EditDiffLine {
  mark: "+" | "-";
  text: string;
}

/** The file an edit tool call touched and the lines it removed ("-") and added ("+"). */
export interface EditDiff {
  path: string;
  lines: EditDiffLine[];
}

/** Text split into lines; a trailing newline does not add an empty last line, and empty text has none. */
function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function marked(mark: EditDiffLine["mark"], text: string): EditDiffLine[] {
  return linesOf(text).map((line) => ({ mark, text: line }));
}

function replacement(edit: unknown): EditDiffLine[] | null {
  if (!isRecord(edit) || typeof edit.old_string !== "string" || typeof edit.new_string !== "string") return null;
  return [...marked("-", edit.old_string), ...marked("+", edit.new_string)];
}

/** The diff lines of an `Edit` (old then new), `MultiEdit` (one such block per edit) or `Write` (all new)
 *  call, built from its input JSON, with the edited file's path. Null for any other tool, any other
 *  input shape, or input that is not valid JSON. */
export function editDiff(name: string, inputJson: string): EditDiff | null {
  let input: unknown;
  try {
    input = JSON.parse(inputJson);
  } catch {
    return null;
  }
  if (!isRecord(input) || typeof input.file_path !== "string") return null;
  const path = input.file_path;
  if (name === "Write") {
    return typeof input.content === "string" ? { path, lines: marked("+", input.content) } : null;
  }
  if (name === "Edit") {
    const lines = replacement(input);
    return lines === null ? null : { path, lines };
  }
  if (name === "MultiEdit") {
    if (!Array.isArray(input.edits)) return null;
    const blocks = input.edits.map(replacement);
    if (blocks.some((block) => block === null)) return null;
    return { path, lines: blocks.flatMap((block) => block ?? []) };
  }
  return null;
}
