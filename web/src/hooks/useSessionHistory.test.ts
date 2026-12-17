import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTerminalHistory } from "../api/queries";
import type { TerminalHistoryEntry } from "../api/types";
import { useSessionHistory } from "./useSessionHistory";

vi.mock("../api/queries", () => ({ fetchTerminalHistory: vi.fn() }));

const entry = (uuid: string): TerminalHistoryEntry => ({ role: "user", kind: "text", text: uuid, uuid });
const page = (uuids: string[], next_before: number | null) => ({ entries: uuids.map(entry), next_before });
const texts = (entries: { text: string }[]) => entries.map((e) => e.text);

describe("useSessionHistory recovery reload", () => {
  beforeEach(() => {
    vi.mocked(fetchTerminalHistory).mockReset();
  });

  it("keeps earlier pages, the cursor and firstPageOnly=false when only the recovery key changes", async () => {
    vi.mocked(fetchTerminalHistory)
      .mockResolvedValueOnce(page(["n1", "n2"], 40))
      .mockResolvedValueOnce(page(["o1"], 10))
      .mockResolvedValueOnce(page(["n1", "n2", "n3"], 40))
      .mockResolvedValueOnce(page(["o0"], null));
    const hook = renderHook(({ recovery }) => useSessionHistory("mock-1", true, 0, recovery), { initialProps: { recovery: 0 } });
    await waitFor(() => expect(hook.result.current.firstPageLoaded).toBe(true));
    act(() => hook.result.current.loadEarlier());
    await waitFor(() => expect(texts(hook.result.current.entries)).toEqual(["o1", "n1", "n2"]));

    hook.rerender({ recovery: 1 });
    expect(hook.result.current.firstPageLoaded).toBe(false);
    await waitFor(() => expect(hook.result.current.firstPageLoaded).toBe(true));

    expect(texts(hook.result.current.entries)).toEqual(["o1", "n1", "n2", "n3"]);
    expect(hook.result.current.firstPageOnly).toBe(false);
    expect(hook.result.current.hasEarlier).toBe(true);
    // The cursor stayed at the earlier page's, so the next Load earlier asks for 10, not 40.
    act(() => hook.result.current.loadEarlier());
    await waitFor(() => expect(fetchTerminalHistory).toHaveBeenCalledTimes(4));
    expect(vi.mocked(fetchTerminalHistory).mock.calls[3][1]).toBe(10);
  });

  it("starts over when the session id changes, reading as not loaded until its history arrives", async () => {
    vi.mocked(fetchTerminalHistory).mockResolvedValueOnce(page(["a1"], null)).mockResolvedValueOnce(page(["b1"], null));
    const hook = renderHook(({ id }) => useSessionHistory(id, true, 0, 0), { initialProps: { id: "mock-1" } });
    await waitFor(() => expect(hook.result.current.firstPageLoaded).toBe(true));

    hook.rerender({ id: "mock-2" });
    expect(hook.result.current.firstPageLoaded).toBe(false);
    await waitFor(() => expect(texts(hook.result.current.entries)).toEqual(["b1"]));
    expect(hook.result.current.firstPageLoaded).toBe(true);
  });
});
