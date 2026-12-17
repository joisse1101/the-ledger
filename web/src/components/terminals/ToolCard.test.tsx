import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DisplayEntry } from "../../lib/conversation";
import { ToolCard } from "./ToolCard";

type Tool = Extract<DisplayEntry, { type: "tool" }>;

const tool = (overrides: Partial<Tool> = {}): Tool => ({
  type: "tool",
  key: "k",
  time: "13:05",
  name: "Edit",
  toolId: null,
  summary: "src/total.ts",
  input: '{\n  "file_path": "src/total.ts"\n}',
  result: { text: "edited", isError: false, truncated: false },
  defaultOpen: false,
  ...overrides,
});

describe("ToolCard", () => {
  it("names the tool and its main argument, collapsed", () => {
    render(<ToolCard tool={tool()} />);

    const head = screen.getByRole("button", { name: /Edit/ });
    expect(head).toHaveTextContent("src/total.ts");
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("edited")).not.toBeInTheDocument();
  });

  it("expands to the full input and result when tapped, and collapses again", () => {
    render(<ToolCard tool={tool()} />);

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));

    expect(screen.getByText(/"file_path": "src\/total.ts"/)).toBeInTheDocument();
    expect(screen.getByText("edited")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.queryByText("edited")).not.toBeInTheDocument();
  });

  it("is open with its output when it is a failed command", () => {
    const failed = tool({
      name: "Bash",
      summary: "npm test",
      result: { text: "1 failed", isError: true, truncated: false },
      defaultOpen: true,
    });
    render(<ToolCard tool={failed} />);

    expect(screen.getByRole("button", { name: /Bash/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("lets the user close a failed command that opened by default", () => {
    render(<ToolCard tool={tool({ name: "Bash", defaultOpen: true, result: { text: "boom", isError: true, truncated: false } })} />);

    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));

    expect(screen.queryByText("boom")).not.toBeInTheDocument();
  });

  it("says it is running while no result has arrived", () => {
    render(<ToolCard tool={tool({ result: null })} />);

    expect(screen.getByText("Running")).toBeInTheDocument();
  });

  it("says Failed, not Running, when the session crashed during this call", () => {
    render(<ToolCard tool={tool({ result: null })} interrupted />);

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Running")).not.toBeInTheDocument();
  });

  const open = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));

  it("shows an Edit as marked lines in place of the raw input", () => {
    const input = JSON.stringify({ file_path: "src/a.ts", old_string: "one\ntwo", new_string: "three" });
    render(<ToolCard tool={tool({ input })} />);
    open("Edit");

    const group = screen.getByRole("group", { name: "Edit of src/a.ts" });
    expect(Array.from(group.children).map((line) => line.textContent)).toEqual(["-one", "-two", "+three"]);
    expect(screen.queryByText("Input")).not.toBeInTheDocument();
    expect(screen.getByText("edited")).toBeInTheDocument();
  });

  it("shows a MultiEdit's edits one after another", () => {
    const input = JSON.stringify({
      file_path: "src/a.ts",
      edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }],
    });
    render(<ToolCard tool={tool({ name: "MultiEdit", input })} />);
    open("MultiEdit");

    const group = screen.getByRole("group", { name: "Edit of src/a.ts" });
    expect(Array.from(group.children).map((line) => line.textContent)).toEqual(["-a", "+b", "-c", "+d"]);
  });

  it("shows a Write as added lines, as text and not as HTML", () => {
    const input = JSON.stringify({ file_path: "new.html", content: "<b>hi</b>" });
    render(<ToolCard tool={tool({ name: "Write", input })} />);
    open("Write");

    expect(screen.getByText("<b>hi</b>")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Edit of new.html" }).querySelector("b")).toBeNull();
  });

  it("counts the lines it does not draw in a very long diff", () => {
    const content = Array.from({ length: 250 }, (_, n) => `line ${n}`).join("\n");
    render(<ToolCard tool={tool({ name: "Write", input: JSON.stringify({ file_path: "big.txt", content }) })} />);
    open("Write");

    expect(screen.getByRole("group", { name: "Edit of big.txt" }).children).toHaveLength(200);
    expect(screen.getByText("50 more lines")).toBeInTheDocument();
  });

  it("falls back to the raw input when the diff cannot be built", () => {
    render(<ToolCard tool={tool({ input: "not json" })} />);
    open("Edit");

    expect(screen.getByText("not json")).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("calls onReview with the file's path from the Review in Changes button", () => {
    const onReview = vi.fn();
    const input = JSON.stringify({ file_path: "src/a.ts", old_string: "a", new_string: "b" });
    render(<ToolCard tool={tool({ input })} onReview={onReview} />);
    open("Edit");

    fireEvent.click(screen.getByRole("button", { name: "Review in Changes" }));

    expect(onReview).toHaveBeenCalledWith("src/a.ts");
  });

  it("still offers the button for unfamiliar input that holds a file_path", () => {
    const onReview = vi.fn();
    render(<ToolCard tool={tool({ input: '{"file_path":"src/total.ts","other":1}' })} onReview={onReview} />);
    open("Edit");

    fireEvent.click(screen.getByRole("button", { name: "Review in Changes" }));

    expect(onReview).toHaveBeenCalledWith("src/total.ts");
    expect(screen.getByText(/"other":1/)).toBeInTheDocument();
  });

  it("offers no button without a file path, or on a Read card, or without onReview", () => {
    const view = render(<ToolCard tool={tool({ input: "{}" })} onReview={vi.fn()} />);
    open("Edit");
    expect(screen.queryByRole("button", { name: "Review in Changes" })).not.toBeInTheDocument();
    view.unmount();

    const read = tool({ name: "Read", input: '{"file_path":"src/a.ts"}' });
    const second = render(<ToolCard tool={read} onReview={vi.fn()} />);
    open("Read");
    expect(screen.queryByRole("button", { name: "Review in Changes" })).not.toBeInTheDocument();
    second.unmount();

    render(<ToolCard tool={tool()} />);
    open("Edit");
    expect(screen.queryByRole("button", { name: "Review in Changes" })).not.toBeInTheDocument();
  });
});
