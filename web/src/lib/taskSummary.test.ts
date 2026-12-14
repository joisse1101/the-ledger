import { describe, expect, it } from "vitest";
import type { BackgroundTask, TaskState } from "../api/types";
import { summarizeTasks } from "./taskSummary";

const task = (id: string, state: TaskState, unfinished = false): BackgroundTask => ({
  id, name: id, description: "", state, end_status: null, started_at: 1, ended_at: null,
  last_tool: null, summary: null, output_file: null, unfinished,
});

describe("summarizeTasks", () => {
  it("returns empty text and zero counts for no tasks", () => {
    const summary = summarizeTasks([], false);

    expect(summary.text).toBe("");
    expect(summary.total).toBe(0);
  });

  it("says '1 background task' for one task", () => {
    expect(summarizeTasks([task("a", "running")], false).text).toBe("1 background task: 1 running");
  });

  it("lists counts in the order failed, running, waiting, done", () => {
    const tasks = [task("a", "done"), task("b", "waiting"), task("c", "running"), task("d", "failed")];

    expect(summarizeTasks(tasks, false).text).toBe("4 background tasks: 1 failed · 1 running · 1 waiting · 1 done");
  });

  it("leaves zero counts out", () => {
    const tasks = [task("a", "done"), task("b", "done"), task("c", "failed")];

    expect(summarizeTasks(tasks, false).text).toBe("3 background tasks: 1 failed · 2 done");
  });

  it("counts running and waiting tasks as unfinished after the session ended", () => {
    const tasks = [task("a", "running", true), task("b", "waiting", true), task("c", "done")];

    const summary = summarizeTasks(tasks, true);

    expect(summary.text).toBe("3 background tasks: 2 unfinished · 1 done");
    expect(summary.counts).toEqual({ failed: 0, running: 0, waiting: 0, done: 1, unfinished: 2 });
  });

  it("splits the text into the head and the counts for the bar", () => {
    const summary = summarizeTasks([task("a", "failed"), task("b", "done")], false);

    expect(summary.head).toBe("2 background tasks");
    expect(summary.detail).toBe("1 failed · 1 done");
  });

  it("keeps failed ahead of unfinished after the end", () => {
    const tasks = [task("a", "running", true), task("b", "failed")];

    expect(summarizeTasks(tasks, true).text).toBe("2 background tasks: 1 failed · 1 unfinished");
  });
});
