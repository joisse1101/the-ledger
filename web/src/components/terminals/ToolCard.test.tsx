import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
});
