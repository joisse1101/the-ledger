import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { PendingDecision } from "../../api/types";
import { PromptDock } from "./PromptDock";

let pending: PendingDecision | null = null;
let answerStatus = 200;
let posts: { url: string; body: unknown }[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const ANSWER_URL = "/api/sessions/claude-1/decisions/p1/answer";

beforeEach(() => {
  pending = null;
  answerStatus = 200;
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input === "/api/sessions/claude-1/pending-decision") return json({ pending_decision: pending });
      if (init?.method === "POST") {
        posts.push({ url: input, body: JSON.parse(init.body as string) });
        return answerStatus === 200 ? json({ answered: "p1" }) : json({ detail: "gone" }, answerStatus);
      }
      return json({ detail: "unexpected" }, 500);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function dock(offline: boolean) {
  return <PromptDock sessionId="claude-1" offline={offline} />;
}

function renderDock(offline = false) {
  const client = createQueryClient();
  const view = render(<QueryClientProvider client={client}>{dock(offline)}</QueryClientProvider>);
  return Object.assign(client, {
    setOffline: (next: boolean) => view.rerender(<QueryClientProvider client={client}>{dock(next)}</QueryClientProvider>),
  });
}

const bash: PendingDecision = {
  id: "p1",
  tool_name: "Bash",
  tool_input: { command: "npm test", description: "Run the unit tests" },
};

describe("the permission card", () => {
  it("shows the description above the command", async () => {
    pending = bash;
    renderDock();

    const description = await screen.findByText("Run the unit tests");
    const command = screen.getByText("npm test");
    expect(description.compareDocumentPosition(command) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("labels the fields and words the heading for a shell tool", async () => {
    pending = bash;
    renderDock();

    expect(await screen.findByText("Claude wants to run a command")).toBeInTheDocument();
    expect(screen.getByText("Description")).toBeInTheDocument();
    expect(screen.getByText("Command")).toBeInTheDocument();
  });

  it("keeps the tool name in the heading and labels the input for other tools", async () => {
    pending = { ...bash, tool_name: "Edit", tool_input: { file_path: "a.txt" } };
    renderDock();

    expect(await screen.findByText("Claude wants to use Edit")).toBeInTheDocument();
    expect(screen.getByText("Input")).toBeInTheDocument();
    expect(screen.queryByText("Command")).toBeNull();
  });

  it("posts allow for Allow", async () => {
    pending = bash;
    renderDock();

    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "allow" } }]));
  });

  it("posts allow with always for Always allow", async () => {
    pending = bash;
    renderDock();

    fireEvent.click(await screen.findByRole("button", { name: "Always allow" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "allow", always: true } }]));
  });

  it("posts deny for Deny", async () => {
    pending = bash;
    renderDock();

    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "deny" } }]));
  });

  it("says the prompt was answered elsewhere when the server answers 409", async () => {
    pending = bash;
    answerStatus = 409;
    renderDock();

    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already answered");
  });

  it("shows the prompt as answered elsewhere once another surface answers it", async () => {
    pending = bash;
    const client = renderDock();
    await screen.findByRole("button", { name: "Allow" });

    pending = null;
    await client.invalidateQueries({ queryKey: ["pending-decision", "claude-1"] });

    expect(await screen.findByRole("status")).toHaveTextContent("Bash: Answered elsewhere");
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
  });
});

describe("the permission card offline", () => {
  const controls = () => [
    screen.getByRole("button", { name: "Deny" }),
    screen.getByRole("button", { name: "Allow" }),
    screen.getByRole("button", { name: "Always allow" }),
  ];

  it("disables Deny, Allow and Always allow and says Reconnect to answer", async () => {
    pending = bash;
    renderDock(true);
    await screen.findByText("npm test");

    for (const control of controls()) expect(control).toBeDisabled();
    expect(screen.getByText("Reconnect to answer")).toBeInTheDocument();
  });

  it("enables the controls again once back online", async () => {
    pending = bash;
    const client = renderDock(true);
    await screen.findByText("npm test");

    client.setOffline(false);

    for (const control of controls()) expect(control).toBeEnabled();
    expect(screen.queryByText("Reconnect to answer")).toBeNull();
  });

  it("shows Answered elsewhere when it was answered during the outage", async () => {
    pending = bash;
    const client = renderDock(true);
    await screen.findByText("npm test");

    pending = null;
    client.setOffline(false);
    await client.invalidateQueries({ queryKey: ["pending-decision", "claude-1"] });

    expect(await screen.findByRole("status")).toHaveTextContent("Bash: Answered elsewhere");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("keeps the last card when the pending read fails", async () => {
    pending = bash;
    const client = renderDock(true);
    await screen.findByText("npm test");

    vi.mocked(fetch).mockImplementation(async () => json({ detail: "down" }, 502));
    await client.invalidateQueries({ queryKey: ["pending-decision", "claude-1"] });

    expect(screen.getByText("npm test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
  });
});

describe("the permission card layout", () => {
  it("puts Deny before Allow and shows Always allow as a link, not a button style", async () => {
    pending = bash;
    renderDock();

    const deny = await screen.findByRole("button", { name: "Deny" });
    const allow = screen.getByRole("button", { name: "Allow" });
    const always = screen.getByRole("button", { name: "Always allow" });
    expect(deny.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(allow.compareDocumentPosition(always) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(allow).toHaveClass("button-primary");
    expect(always).not.toHaveClass("button");
    expect(always).not.toHaveClass("button-primary");
  });
});

describe("the plan card", () => {
  const plan: PendingDecision = { id: "p1", tool_name: "ExitPlanMode", tool_input: { plan: "1. Add a test" } };

  it("shows the plan and posts allow for Approve", async () => {
    pending = plan;
    renderDock();
    expect(await screen.findByText("1. Add a test")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "allow" } }]));
  });

  it("posts deny with the note as the reason for Keep planning", async () => {
    pending = plan;
    renderDock();
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "also add a test" } });

    fireEvent.click(screen.getByRole("button", { name: "Keep planning" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "deny", reason: "also add a test" } }]));
  });

  it("posts deny without a reason when the note is empty", async () => {
    pending = plan;
    renderDock();

    fireEvent.click(await screen.findByRole("button", { name: "Keep planning" }));

    await waitFor(() => expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "deny" } }]));
  });
});

describe("the question card", () => {
  it("posts the chosen label under the question's text", async () => {
    pending = {
      id: "p1",
      tool_name: "AskUserQuestion",
      tool_input: {
        questions: [
          {
            question: "Which colour?",
            header: "Colour",
            multiSelect: false,
            options: [{ label: "Blue", description: "" }, { label: "Red", description: "" }],
          },
        ],
      },
    };
    renderDock();

    fireEvent.click(await screen.findByRole("radio", { name: "Blue" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));

    await waitFor(() =>
      expect(posts).toEqual([{ url: ANSWER_URL, body: { decision: "answer", answers: { "Which colour?": "Blue" } } }]),
    );
  });
});
