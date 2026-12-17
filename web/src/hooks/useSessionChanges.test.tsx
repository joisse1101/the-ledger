import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { deviceAuth } from "../api/deviceAuth";
import type { SessionState } from "../api/types";
import { CHANGES_POLL_MS, useSessionChanges } from "./useSessionChanges";

const answer = { available: true, reason: null, base_commit_short: "abc", files: [], truncated: false };

interface Props {
  shown: boolean;
  ended: boolean;
  state: SessionState | null;
  finishedEditCount: number;
}
const base: Props = { shown: true, ended: false, state: "idle", finishedEditCount: 0 };

function render(initial: Props = base) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook((props: Props) => useSessionChanges({ portalId: "mock-1", ...props }), {
    wrapper,
    initialProps: initial,
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useSessionChanges", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.spyOn(deviceAuth, "terminalFetch").mockResolvedValue(answer);
  });
  afterEach(() => {
    fetchMock.mockRestore();
    vi.useRealTimers();
  });

  it("fetches once on mount without refetching existing history", async () => {
    render({ ...base, finishedEditCount: 3 });

    await advance(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refetches when a finished edit result arrives", async () => {
    const hook = render();
    await advance(0);

    hook.rerender({ ...base, finishedEditCount: 1 });
    await advance(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refetches when the state goes from busy to idle", async () => {
    const hook = render({ ...base, state: "busy" });
    await advance(0);

    hook.rerender({ ...base, state: "idle" });
    await advance(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refetches by poll while shown and stops when hidden or ended", async () => {
    const hook = render();
    await advance(0);

    await advance(CHANGES_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    hook.rerender({ ...base, ended: true });
    await advance(CHANGES_POLL_MS * 3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not poll while hidden, and refetches when shown again", async () => {
    const hook = render({ ...base, shown: false });
    await advance(CHANGES_POLL_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    hook.rerender({ ...base, shown: true });
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refresh() refetches at once", async () => {
    const hook = render();
    await advance(0);

    act(() => hook.result.current.refresh());
    await advance(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
