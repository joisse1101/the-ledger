import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { createQueryClient } from "../api/queryClient";
import { fetchTaskOutput, TASK_OUTPUT_POLL_MS } from "../api/queries";
import { useTaskOutput } from "./useTaskOutput";

vi.mock("../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/queries")>()),
  fetchTaskOutput: vi.fn(),
}));

const fetchMock = vi.mocked(fetchTaskOutput);
const output = (text: string) => ({ text, truncated: false, source: "file" as const });

function render(running: boolean) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(({ on }) => useTaskOutput("mock-1", "task-a", on), { wrapper, initialProps: { on: running } });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useTaskOutput", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("fetches once and exposes the output", async () => {
    fetchMock.mockResolvedValue(output("line 1"));
    const hook = render(false);

    await advance(0);

    expect(fetchMock).toHaveBeenCalledWith("mock-1", "task-a");
    expect(hook.result.current.data?.text).toBe("line 1");
    expect(hook.result.current.notFound).toBe(false);
  });

  it("refetches every poll interval while the task runs", async () => {
    fetchMock.mockResolvedValueOnce(output("a")).mockResolvedValue(output("a\nb"));
    const hook = render(true);
    await advance(0);

    await advance(TASK_OUTPUT_POLL_MS);
    await advance(50); // lets the query client hand the new result to React

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hook.result.current.data?.text).toBe("a\nb");
  });

  it("stops polling once the task is no longer running", async () => {
    fetchMock.mockResolvedValue(output("a"));
    const hook = render(true);
    await advance(0);
    hook.rerender({ on: false });
    const callsBefore = fetchMock.mock.calls.length;

    await advance(TASK_OUTPUT_POLL_MS * 3);

    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it("stops polling when the view unmounts", async () => {
    fetchMock.mockResolvedValue(output("a"));
    const hook = render(true);
    await advance(0);
    hook.unmount();
    const callsBefore = fetchMock.mock.calls.length;

    await advance(TASK_OUTPUT_POLL_MS * 3);

    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it("reports notFound on a 404 and does not poll again", async () => {
    fetchMock.mockRejectedValue(new ApiError(404, "Not found"));
    const hook = render(true);
    await advance(0);

    await advance(TASK_OUTPUT_POLL_MS * 3);

    expect(hook.result.current.notFound).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not leave the query in an error state on a 404, so no server banner is raised", async () => {
    fetchMock.mockRejectedValue(new ApiError(404, "Not found"));
    const client = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useTaskOutput("mock-1", "task-a", true), { wrapper });
    await advance(0);

    expect(hook.result.current.error).toBeNull();
    expect(client.getQueryCache().getAll().every((query) => query.state.status !== "error")).toBe(true);
  });

  it("still reports a 500 as an error", async () => {
    fetchMock.mockRejectedValue(new ApiError(500, "Boom"));
    const hook = render(false);
    await advance(0);

    expect(hook.result.current.error).toBeInstanceOf(ApiError);
    expect(hook.result.current.notFound).toBe(false);
  });
});
