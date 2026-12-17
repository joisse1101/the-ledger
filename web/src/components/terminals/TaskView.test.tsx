import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { BackgroundTask, TaskOutputResponse } from "../../api/types";
import { TaskView } from "./TaskView";

vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const task = (extra: Partial<BackgroundTask> = {}): BackgroundTask => ({
  id: "t1", name: "test-runner", description: "Run the suite", state: "running", end_status: null,
  started_at: 1_700_000_000, ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false, ...extra,
});

function stubOutput(response: TaskOutputResponse | "missing") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      response === "missing"
        ? new Response(JSON.stringify({ detail: "no such task" }), { status: 404, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
}

function renderView(props: Partial<Parameters<typeof TaskView>[0]> = {}) {
  const onBack = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TaskView sessionId="s1" task={task()} ended={false} onBack={onBack} {...props} />
    </QueryClientProvider>,
  );
  return onBack;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TaskView", () => {
  it("says which task is viewed and shows its output as text", async () => {
    stubOutput({ text: "ran 3 tests\n<b>not html</b>", truncated: false, source: "file" });
    renderView();

    expect(screen.getByText(/Viewing/)).toHaveTextContent("Viewing test-runner, a background task. Running · Run the suite");
    const output = await screen.findByLabelText("Task output");
    expect(output).toHaveTextContent("ran 3 tests");
    expect(output.querySelector("b")).toBeNull();
  });

  it("reads 'Failed · description' in the Viewing line, and drops the dot without a description", async () => {
    stubOutput({ text: "", truncated: false, source: "progress" });
    const first = render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskView sessionId="s1" task={task({ state: "failed", description: "Run the api tests" })} ended={false} onBack={() => {}} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Viewing/)).toHaveTextContent("Viewing test-runner, a background task. Failed · Run the api tests");
    await screen.findByText("No output yet");
    first.unmount();

    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskView sessionId="s1" task={task({ state: "failed", description: "" })} ended={false} onBack={() => {}} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Viewing/).textContent).toBe("Viewing test-runner, a background task. Failed");
    await screen.findByText("No output yet");
  });

  it("says 'No output yet' when there is none", async () => {
    stubOutput({ text: "", truncated: false, source: "progress" });
    renderView();

    expect(await screen.findByText("No output yet")).toBeInTheDocument();
  });

  it("says earlier output is not shown when the output was cut", async () => {
    stubOutput({ text: "the tail", truncated: true, source: "file" });
    renderView();

    expect(await screen.findByText("Earlier output is not shown.")).toBeInTheDocument();
    expect(screen.getByLabelText("Task output")).toHaveTextContent("the tail");
  });

  it("says the output is no longer available on a 404", async () => {
    stubOutput("missing");
    renderView();

    expect(await screen.findByText("Output is no longer available")).toBeInTheDocument();
  });

  it("goes back to main from its button", async () => {
    stubOutput({ text: "x", truncated: false, source: "file" });
    const onBack = renderView();

    fireEvent.click(screen.getByRole("button", { name: "Back to main" }));

    expect(onBack).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByLabelText("Task output")).toBeInTheDocument());
  });

  it("shows a cross, Failed and the summary text for a failed task", async () => {
    stubOutput({ text: "", truncated: false, source: "progress" });
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskView sessionId="s1" task={task({ state: "failed", summary: "exit code 1" })} ended={false} onBack={() => {}} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("exit code 1")).toBeInTheDocument();
    expect(container.querySelector('svg[data-state="failed"]')).not.toBeNull();
    await screen.findByText("No output yet");
  });

  it("shows no error line for a failed task without a summary", async () => {
    stubOutput({ text: "", truncated: false, source: "progress" });
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskView sessionId="s1" task={task({ state: "failed", summary: null })} ended={false} onBack={() => {}} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Failed")).toBeInTheDocument();
    await screen.findByText("No output yet");
    // Only the "Viewing" line and the "No output yet" line: no error line between them.
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("shows Unfinished for a running task once the session has ended", async () => {
    stubOutput({ text: "partial", truncated: false, source: "file" });
    renderView({ ended: true });

    expect(screen.getByText("Unfinished")).toBeInTheDocument();
    expect(await screen.findByLabelText("Task output")).toHaveTextContent("partial");
  });
});
