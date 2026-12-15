import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BackgroundTask, TaskState } from "../../api/types";
import { TaskBar } from "./TaskBar";

const STARTED = Date.UTC(2026, 10, 23, 12, 0, 0) / 1000;

const task = (name: string, state: TaskState, extra: Partial<BackgroundTask> = {}): BackgroundTask => ({
  id: name, name, description: `${name} work`, state, end_status: null, started_at: STARTED,
  ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false, ...extra,
});

const bar = () => screen.getByRole("button", { name: /background task/ });

describe("TaskBar", () => {
  it("shows the total and a count per state, leaving out zero counts", () => {
    render(<TaskBar tasks={[task("a", "failed"), task("b", "running"), task("c", "done")]} omitted={0} ended={false} />);

    expect(within(bar()).getByText("3 background tasks")).toBeInTheDocument();
    expect(within(bar()).getByText("1 failed · 1 running · 1 done")).toBeInTheDocument();
    expect(bar()).not.toHaveTextContent("waiting");
  });

  it("says '1 background task' for a single task", () => {
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} />);

    expect(within(bar()).getByText("1 background task")).toBeInTheDocument();
  });

  it("shows no bar when there are no tasks", () => {
    const { container } = render(<TaskBar tasks={[]} omitted={0} ended={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("counts running tasks as unfinished once the session ended", () => {
    const tasks = [task("a", "running"), task("b", "running"), task("c", "done")];
    render(<TaskBar tasks={tasks} omitted={0} ended />);

    expect(within(bar()).getByText("3 background tasks")).toBeInTheDocument();
    expect(within(bar()).getByText("2 unfinished · 1 done")).toBeInTheDocument();
  });

  it("opens and closes the list from the bar, with aria-expanded following", () => {
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} />);
    expect(bar()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();

    fireEvent.click(bar());
    expect(bar()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Tasks in this session" })).toBeInTheDocument();

    fireEvent.click(bar());
    expect(bar()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("lists Main first and then the tasks in the order given", () => {
    const tasks = [task("test-runner", "done"), task("general-purpose", "done"), task("task-applier", "done")];
    render(<TaskBar tasks={tasks} omitted={0} ended={false} />);

    fireEvent.click(bar());

    const names = within(screen.getByRole("list")).getAllByRole("listitem").map((item) => item.querySelector("b")?.textContent);
    expect(names).toEqual(["Main", "test-runner", "general-purpose", "task-applier"]);
  });

  it("shows the name, start time, state word and description of a task", () => {
    render(<TaskBar tasks={[task("test-runner", "running", { description: "Run the suite" })]} omitted={0} ended={false} />);

    fireEvent.click(bar());

    const row = screen.getByText("test-runner").closest("li") as HTMLElement;
    expect(row).toHaveTextContent(/\d\d:\d\d/);
    expect(row).toHaveTextContent("Running · Run the suite");
  });

  it("shows Failed for a failed task and Unfinished for an unfinished one", () => {
    render(<TaskBar tasks={[task("a", "failed"), task("b", "running", { unfinished: true })]} omitted={0} ended />);

    fireEvent.click(bar());

    expect(screen.getByText("a").closest("li")).toHaveTextContent("Failed");
    expect(screen.getByText("a").closest("li")?.querySelector('svg[data-state="failed"]')).not.toBeNull();
    expect(screen.getByText("b").closest("li")).toHaveTextContent("Unfinished");
  });

  it("ends the list with a line for tasks left out", () => {
    render(<TaskBar tasks={[task("a", "running")]} omitted={1} ended={false} />);

    fireEvent.click(bar());

    expect(screen.getByText("1 more task is running and not listed")).toBeInTheDocument();
  });

  it("says 'N more tasks' for several left-out tasks and no line for none", () => {
    const { rerender } = render(<TaskBar tasks={[task("a", "running")]} omitted={3} ended={false} />);
    fireEvent.click(bar());
    expect(screen.getByText("3 more tasks are running and not listed")).toBeInTheDocument();

    rerender(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} />);
    expect(screen.queryByText(/not listed/)).not.toBeInTheDocument();
  });

  it("makes the rows non-interactive", () => {
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} />);

    fireEvent.click(bar());

    expect(within(screen.getByRole("list")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("makes the rows buttons when a pick handler is given, and reports the task or Main", () => {
    const onOpen = vi.fn();
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} onOpen={onOpen} />);
    fireEvent.click(bar());

    fireEvent.click(within(screen.getByRole("list")).getByRole("button", { name: /^a/ }));

    expect(onOpen).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();

    fireEvent.click(bar());
    fireEvent.click(within(screen.getByRole("list")).getByRole("button", { name: /^Main/ }));
    expect(onOpen).toHaveBeenLastCalledWith(null);
  });

  it("marks the open task's row as current", () => {
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} onOpen={() => {}} openId="a" />);
    fireEvent.click(bar());

    expect(within(screen.getByRole("list")).getByRole("button", { name: /^a/ })).toHaveAttribute("aria-current", "true");
  });

  it("opens the list as a 'Tasks in this session' sheet on a phone, and picking a task closes it", () => {
    const onOpen = vi.fn();
    render(<TaskBar tasks={[task("a", "running")]} omitted={0} ended={false} onOpen={onOpen} sheet />);
    expect(screen.queryByRole("heading", { name: "Tasks in this session" })).not.toBeInTheDocument();

    fireEvent.click(bar());
    expect(screen.getByRole("heading", { name: "Tasks in this session" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^a/ }));

    expect(onOpen).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("heading", { name: "Tasks in this session" })).not.toBeInTheDocument();
  });
});
