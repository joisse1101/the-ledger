import { describe, expect, it } from "vitest";
import type { SdkMessage, TerminalHistoryEntry } from "../api/types";
import {
  buildTimeline,
  type DisplayEntry,
  editDiff,
  entriesFromEvent,
  entriesFromHistory,
  formatTime,
  mergeEntries,
  type RawEntry,
  toolSummary,
} from "./conversation";

const NOW = new Date("2026-12-07T15:00:00");
const AT = "2026-12-07T13:05:00";

const assistant = (content: unknown[], uuid?: string): SdkMessage => ({ kind: "AssistantMessage", content, uuid });
const user = (content: unknown, uuid?: string): SdkMessage => ({ kind: "UserMessage", content, uuid });
const live = (seq: number, message: SdkMessage, at = AT) => entriesFromEvent(seq, message, at);
const entries = (items: ReturnType<typeof buildTimeline>): DisplayEntry[] =>
  items.flatMap((item) => (item.type === "entry" ? [item.entry] : []));

describe("formatTime", () => {
  it("shows an afternoon time in 24-hour form", () => {
    expect(formatTime("2026-12-07T15:05:00")).toBe("15:05");
  });

  it("keeps the leading zero of an early hour", () => {
    expect(formatTime("2026-12-07T09:30:00")).toBe("09:30");
  });
});

describe("entriesFromEvent", () => {
  it("turns an assistant message into one entry per block, in order", () => {
    const raw = live(1, assistant([{ text: "I will look" }, { thinking: "hmm" }, { id: "t1", name: "Read", input: { file_path: "a.ts" } }]));

    expect(raw.map((entry) => [entry.role, entry.kind])).toEqual([
      ["assistant", "text"],
      ["assistant", "thinking"],
      ["assistant", "tool_use"],
    ]);
    expect(raw[2]).toMatchObject({ name: "Read", toolId: "t1" });
  });

  it("reads a user message given as plain text", () => {
    const [entry] = live(2, user("run the tests"));

    expect(entry).toMatchObject({ role: "user", kind: "text", text: "run the tests" });
  });

  it("reads a tool result block, joining text parts and keeping the error flag", () => {
    const [entry] = live(3, user([{ tool_use_id: "t1", content: [{ text: "a" }, { text: "b" }], is_error: true }]));

    expect(entry).toMatchObject({ kind: "tool_result", toolId: "t1", text: "a\nb", isError: true });
  });

  it("shows no entry for session bookkeeping messages", () => {
    for (const kind of [
      "SystemMessage", "ResultMessage", "ConversationResetMessage", "RateLimitEvent", "StreamEvent", "TaskProgressMessage",
    ]) {
      expect(live(4, { kind })).toEqual([]);
    }
  });

  it("makes an unsupported entry from a message kind it does not know", () => {
    const [entry] = live(5, { kind: "FutureMessage" });

    expect(entry).toMatchObject({ kind: "unsupported", text: "FutureMessage" });
  });

  it("makes an unsupported entry from a block it does not know", () => {
    const [entry] = live(6, assistant([{ strange: true }]));

    expect(entry.kind).toBe("unsupported");
  });
});

describe("buildTimeline", () => {
  it("keeps the user's message, the tool card and Claude's reply in that order", () => {
    const raw = [
      ...live(1, user("run the tests")),
      ...live(2, assistant([{ id: "t1", name: "Bash", input: { command: "npm test" } }])),
      ...live(3, user([{ tool_use_id: "t1", content: "14 passed" }])),
      ...live(4, assistant([{ text: "All pass" }])),
    ];

    const shown = entries(buildTimeline(raw, NOW));

    expect(shown.map((entry) => entry.type)).toEqual(["text", "tool", "text"]);
    expect(shown[1]).toMatchObject({ name: "Bash", summary: "npm test", result: { text: "14 passed", isError: false } });
  });

  it("pairs a result with its call by tool id even when results arrive out of order", () => {
    const raw = [
      ...live(1, assistant([{ id: "a", name: "Read", input: { file_path: "a" } }, { id: "b", name: "Read", input: { file_path: "b" } }])),
      ...live(2, user([{ tool_use_id: "b", content: "B" }])),
      ...live(3, user([{ tool_use_id: "a", content: "A" }])),
    ];

    const [first, second] = entries(buildTimeline(raw, NOW));

    expect(first).toMatchObject({ summary: "a", result: { text: "A" } });
    expect(second).toMatchObject({ summary: "b", result: { text: "B" } });
  });

  it("pairs saved history, which has no tool ids, in the order the calls were made", () => {
    const saved: TerminalHistoryEntry[] = [
      { role: "assistant", kind: "tool_use", name: "Bash", input: '{"command":"ls"}', timestamp: AT },
      { role: "user", kind: "tool_result", text: "a.ts", timestamp: AT },
    ];

    const [tool] = entries(buildTimeline(entriesFromHistory(saved, "newest"), NOW));

    expect(tool).toMatchObject({ type: "tool", name: "Bash", summary: "ls", result: { text: "a.ts" } });
  });

  it("carries the saved tool_use_id into the card and pairs results by it", () => {
    const saved: TerminalHistoryEntry[] = [
      { role: "assistant", kind: "tool_use", name: "Bash", input: '{"command":"a"}', tool_use_id: "t1", timestamp: AT },
      { role: "assistant", kind: "tool_use", name: "Bash", input: '{"command":"b"}', tool_use_id: "t2", timestamp: AT },
      { role: "user", kind: "tool_result", text: "B", tool_use_id: "t2", timestamp: AT },
    ];

    const [first, second] = entries(buildTimeline(entriesFromHistory(saved, "newest"), NOW));

    expect(first).toMatchObject({ toolId: "t1", result: null });
    expect(second).toMatchObject({ toolId: "t2", result: { text: "B" } });
  });

  it("opens a failed shell command by default and leaves other cards closed", () => {
    const raw = [
      ...live(1, assistant([{ id: "f", name: "Bash", input: { command: "false" } }, { id: "g", name: "Read", input: { file_path: "x" } }, { id: "h", name: "Bash", input: { command: "true" } }])),
      ...live(2, user([{ tool_use_id: "f", content: "exit 1", is_error: true }])),
      ...live(3, user([{ tool_use_id: "g", content: "no such file", is_error: true }])),
      ...live(4, user([{ tool_use_id: "h", content: "" }])),
    ];

    const defaults = entries(buildTimeline(raw, NOW)).map((entry) => (entry.type === "tool" ? entry.defaultOpen : null));

    expect(defaults).toEqual([true, false, false]);
  });

  it("opens a failed shell command from saved history by its is_error flag", () => {
    const saved: TerminalHistoryEntry[] = [
      { role: "assistant", kind: "tool_use", name: "Bash", input: '{"command":"false"}', timestamp: AT },
      { role: "user", kind: "tool_result", text: "exit 1", is_error: true, timestamp: AT },
      { role: "assistant", kind: "tool_use", name: "Bash", input: '{"command":"true"}', timestamp: AT },
      { role: "user", kind: "tool_result", text: "", timestamp: AT },
    ];

    const defaults = entries(buildTimeline(entriesFromHistory(saved, "newest"), NOW)).map((entry) =>
      entry.type === "tool" ? [entry.defaultOpen, entry.result?.isError] : null,
    );

    expect(defaults).toEqual([[true, true], [false, false]]);
  });

  it("turns a cleared entry into a cleared marker", () => {
    const marker: RawEntry = {
      key: "cleared:1", uuid: null, role: "assistant", kind: "cleared", timestamp: AT,
      text: "", name: "", input: "", toolId: null, isError: false, truncated: false,
    };

    const [entry] = entries(buildTimeline([marker], NOW));

    expect(entry).toMatchObject({ type: "cleared", key: "cleared:1" });
  });

  it("adds a date break when the day changes, labelling today", () => {
    const raw = [
      ...live(1, user("old"), "2026-12-05T09:00:00"),
      ...live(2, user("newer"), "2026-12-07T09:00:00"),
    ];

    const items = buildTimeline(raw, NOW);

    expect(items.map((item) => item.type)).toEqual(["date", "entry", "date", "entry"]);
    expect(items[2]).toMatchObject({ label: expect.stringMatching(/^Today, /) });
    expect(items[0]).toMatchObject({ label: expect.not.stringMatching(/^Today/) });
  });

  it("shows a result whose call is on an older page as its own card", () => {
    const saved: TerminalHistoryEntry[] = [{ role: "user", kind: "tool_result", text: "late", timestamp: AT }];

    const [card] = entries(buildTimeline(entriesFromHistory(saved, "x"), NOW));

    expect(card).toMatchObject({ type: "tool", name: "Tool result", result: { text: "late" } });
  });
});

describe("mergeEntries", () => {
  it("puts history first, oldest to newest, then live entries", () => {
    const history = entriesFromHistory(
      [
        { role: "user", kind: "text", text: "one", uuid: "u1" },
        { role: "assistant", kind: "text", text: "two", uuid: "u2" },
      ],
      "newest",
    );

    const merged = mergeEntries(history, live(1, assistant([{ text: "three" }], "u3")));

    expect(merged.map((entry) => entry.text)).toEqual(["one", "two", "three"]);
  });

  it("drops a live entry whose uuid history already holds", () => {
    const history = entriesFromHistory([{ role: "assistant", kind: "text", text: "saved copy", uuid: "u2" }], "newest");

    const merged = mergeEntries(history, [...live(1, assistant([{ text: "live copy" }], "u2")), ...live(2, assistant([{ text: "no uuid" }]))]);

    expect(merged.map((entry) => entry.text)).toEqual(["saved copy", "no uuid"]);
  });

  describe("a message this page sent", () => {
    const local = (text: string, at: string, id = "m1-x"): RawEntry => ({
      key: `local:${id}`, uuid: null, role: "user", kind: "text", timestamp: at, text, name: "", input: "",
      toolId: null, isError: false, truncated: false, messageId: id, delivery: "sent",
    });
    const saved = (text: string, timestamp: string) =>
      entriesFromHistory([{ role: "user", kind: "text", text, timestamp, uuid: `u-${timestamp}` }], "newest");

    it("is dropped once history holds the same user message saved at or after the send time", () => {
      const merged = mergeEntries(saved("fix it", "2026-12-07T13:05:01"), [local("fix it", "2026-12-07T13:05:00")]);

      expect(merged.map((entry) => entry.key)).toEqual(["history:newest:0"]);
    });

    it("is dropped when the browser clock is 2 minutes ahead of the saved time", () => {
      const merged = mergeEntries(saved("fix it", "2026-12-07T13:03:00"), [local("fix it", "2026-12-07T13:05:00")]);

      expect(merged.map((entry) => entry.key)).toEqual(["history:newest:0"]);
    });

    it("stays when history only holds the same text from before it was sent", () => {
      const merged = mergeEntries(saved("fix it", "2026-12-07T12:00:00"), [local("fix it", "2026-12-07T13:05:00")]);

      expect(merged.map((entry) => entry.key)).toEqual(["history:newest:0", "local:m1-x"]);
    });

    it("stays when the same text was already on the page a moment before it was sent", () => {
      const history = saved("continue", "2026-12-07T13:04:00");
      const sent = { ...local("continue", "2026-12-07T13:05:00"), savedBefore: new Set(["u-2026-12-07T13:04:00"]) };

      expect(mergeEntries(history, [sent]).map((entry) => entry.key)).toEqual(["history:newest:0", "local:m1-x"]);

      const caughtUp = [...history, ...saved("continue", "2026-12-07T13:05:01")];
      expect(mergeEntries(caughtUp, [sent])).toEqual(caughtUp);
    });

    it("stays when history holds different text", () => {
      const merged = mergeEntries(saved("other", "2026-12-07T13:05:01"), [local("fix it", "2026-12-07T13:05:00")]);

      expect(merged).toHaveLength(2);
    });

    it("lets one saved message account for one local copy only", () => {
      const merged = mergeEntries(saved("ok", "2026-12-07T13:05:01"), [
        local("ok", "2026-12-07T13:05:00", "m1-x"),
        local("ok", "2026-12-07T13:05:00", "m2-x"),
      ]);

      expect(merged.map((entry) => entry.key)).toEqual(["history:newest:0", "local:m2-x"]);
    });
  });

  it("adds an older page in front without changing the keys of the newer one", () => {
    const newest = entriesFromHistory([{ role: "user", kind: "text", text: "n", uuid: "n" }], "newest");
    const older = entriesFromHistory([{ role: "user", kind: "text", text: "o", uuid: "o" }], "50");

    const merged = mergeEntries([...older, ...newest], []);

    expect(merged.map((entry) => entry.key)).toEqual(["history:50:0", "history:newest:0"]);
  });
});

describe("toolSummary", () => {
  it("prefers the command, then a path, then any first text", () => {
    expect(toolSummary('{"command":"ls","path":"/x"}')).toBe("ls");
    expect(toolSummary('{"file_path":"a.ts","old_string":"x"}')).toBe("a.ts");
    expect(toolSummary('{"other":"value"}')).toBe("value");
  });

  it("is empty for input that is not a JSON object", () => {
    expect(toolSummary("")).toBe("");
    expect(toolSummary("[1]")).toBe("");
  });
});

describe("editDiff", () => {
  const json = (value: unknown) => JSON.stringify(value, null, 2);

  it("gives old lines as minus then new lines as plus for Edit", () => {
    const diff = editDiff("Edit", json({ file_path: "a.py", old_string: "x", new_string: "y" }));

    expect(diff).toEqual({ path: "a.py", lines: [{ mark: "-", text: "x" }, { mark: "+", text: "y" }] });
  });

  it("splits a multi-line edit and ignores a trailing newline", () => {
    const diff = editDiff("Edit", json({ file_path: "a.py", old_string: "a\nb\n", new_string: "c\nd\ne" }));

    expect(diff?.lines.map((line) => line.mark + line.text)).toEqual(["-a", "-b", "+c", "+d", "+e"]);
  });

  it("gives one block per edit for MultiEdit", () => {
    const diff = editDiff(
      "MultiEdit",
      json({ file_path: "a.py", edits: [{ old_string: "1", new_string: "2" }, { old_string: "3", new_string: "4" }] }),
    );

    expect(diff?.lines.map((line) => line.mark + line.text)).toEqual(["-1", "+2", "-3", "+4"]);
  });

  it("gives every line of Write as plus, and no lines for empty content", () => {
    expect(editDiff("Write", json({ file_path: "n.txt", content: "a\nb\n" }))?.lines).toEqual([
      { mark: "+", text: "a" },
      { mark: "+", text: "b" },
    ]);
    expect(editDiff("Write", json({ file_path: "n.txt", content: "" }))).toEqual({ path: "n.txt", lines: [] });
  });

  it("returns null for an unfamiliar input, another tool or a missing path", () => {
    expect(editDiff("Edit", json({ file_path: "a.py", old_string: 1 }))).toBeNull();
    expect(editDiff("MultiEdit", json({ file_path: "a.py", edits: [{ old_string: "x" }] }))).toBeNull();
    expect(editDiff("Write", json({ file_path: "a.py" }))).toBeNull();
    expect(editDiff("Edit", json({ old_string: "x", new_string: "y" }))).toBeNull();
    expect(editDiff("Bash", json({ file_path: "a.py", content: "x" }))).toBeNull();
    expect(editDiff("Edit", json(["x"]))).toBeNull();
  });

  it("returns null for invalid JSON", () => {
    expect(editDiff("Edit", "{not json")).toBeNull();
    expect(editDiff("Edit", "")).toBeNull();
  });
});
