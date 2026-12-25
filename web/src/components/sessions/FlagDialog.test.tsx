import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { LiveStatus } from "../../api/types";
import type { FlagSource } from "../../lib/flagDialog";
import { FlagDialog } from "./FlagDialog";

const session = (status: LiveStatus = "ended") => ({
  title: "Flaky widget test", project: "alpha", branch: "fix/flake", status, status_label: status === "ended" ? "Ended" : status,
});

const SESSION: FlagSource = { type: "session", sessionId: "mock-1", session: session() };
const MESSAGE: FlagSource = {
  type: "message", sessionId: "mock-1", session: session(), index: 7, role: "Assistant reply", time: "2026-12-15T02:52:00", text: "The retry hides the timeout.",
};
const CHECKPOINT: FlagSource = {
  type: "checkpoint", sessionId: "mock-1", session: session(), checkpointId: 3, time: "2026-12-15T07:50:00", text: "2 web tests fail", label: "Checkpoint",
};
const NOTE: FlagSource = {
  type: "note", noteId: 5, noteKind: "thought", text: "Check the changelog", createdAt: "2026-12-14T22:05:00", sessionId: null,
};

const TARGETS = {
  targets: [
    { id: "t-beta", label: "beta", kind: "project", path: "C:\\work\\beta", project_path: "C:\\work\\beta" },
    { id: "t-alpha", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha" },
  ],
};
const ISSUE_URL = "https://example.com/mock/alpha/issues/12";
/** An issue the follow-up already links, so the new one is only named by the route's `url`. */
const OTHER_ISSUE = {
  id: 1, provider: "github", host: "example.com", repo: "mock/alpha", number: 3, url: "https://example.com/mock/alpha/issues/3",
  label: "mock/alpha#3", status: "open", title: "Older issue", error: "", checked_at: null,
};

interface Api {
  saveFails?: "offline" | "conflict" | null;
  github?: { url: string } | { error: string } | null;
  /** The session's handover run, as the run route reports it. */
  run?: Record<string, unknown> | null;
  estimate?: { status: number; body: unknown };
  /** The session project's repo; null for a project with none. */
  repo?: string | null;
  repoProvider?: "github" | "gitlab";
  readFails?: boolean;
}

const issue = (provider: "github" | "gitlab", host: string, repo: string, number: number) => ({
  provider, host, repo, number, url: `https://${host}/${repo}/issues/${number}`,
  label: `${provider === "gitlab" ? `${host}/` : ""}${repo} #${number}`,
});
const APP_12 = issue("github", "github.com", "alice/mock-app", 12);
const API_45 = issue("gitlab", "gitlab.example.com", "bob/mock-api", 45);
const KNOWN: Record<string, ReturnType<typeof issue>> = { [APP_12.url]: APP_12, [API_45.url]: API_45, "#12": APP_12 };
const NOT_AN_ISSUE = "“mock-api/45” is not an issue link or number. Paste a GitHub or GitLab issue link, or a number such as #123.";

/** Stands in for the server's reading of the text: only the entries in `KNOWN` are issues. */
function readText(body: Record<string, unknown>) {
  const taken = new Set(body.linked as string[]);
  const issues: ReturnType<typeof issue>[] = [];
  const left: string[] = [];
  let error: string | null = null;
  for (const entry of String(body.text).split(/[\s,]+/).filter(Boolean)) {
    const found = KNOWN[entry];
    if (found && !taken.has(found.url)) {
      taken.add(found.url);
      issues.push(found);
    } else {
      left.push(entry);
      error ??= found ? `GitHub ${found.label} is already added.` : NOT_AN_ISSUE;
    }
  }
  return { issues, left, error };
}

function stubApi(api: Api = {}) {
  const calls: { url: string; method: string; body: Record<string, unknown> | undefined }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url: input, method, body });
      const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/repo-targets") return respond(TARGETS);
      if (input.startsWith("/api/issue-repo")) {
        return respond({ repo: api.repo === null ? null : { provider: api.repoProvider ?? "github", label: api.repo ?? "alice/mock-app" } });
      }
      if (input === "/api/issue-links/read") {
        if (api.readFails) throw new TypeError("offline");
        return respond(readText(body!));
      }
      if (input === "/api/follow-ups/draft") return respond({ title: "Retry hides the timeout", prompt: "p", issue_body: "## Body" });
      if (input.endsWith("/handover/estimate")) {
        return api.estimate ? respond(api.estimate.body, api.estimate.status) : respond({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 });
      }
      if (input.endsWith("/handover/write")) return respond({ run: { action: "handover", state: "running", model: "sonnet" } }, 202);
      if (input.endsWith("/handover/run")) return respond({ run: api.run ?? null });
      if (input.endsWith("/github-issue")) return respond({ follow_up: { id: 9, title: "t", issues: [OTHER_ISSUE] }, url: ISSUE_URL });
      if (method === "POST") {
        if (api.saveFails === "offline") throw new TypeError("offline");
        if (api.saveFails === "conflict") return respond({ detail: "This message is already flagged." }, 409);
        return respond({ follow_up: { id: 9, title: "Retry hides the timeout" }, github: api.github ?? null }, 201);
      }
      return respond({});
    }),
  );
  return calls;
}

function Where() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function Opener({ source }: { source: FlagSource }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Flag
      </button>
      {open && <FlagDialog source={source} onClose={() => setOpen(false)} />}
    </>
  );
}

function open(source: FlagSource) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/sessions?view=timeline&session=mock-1&status=ended"]}>
        <Opener source={source} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const opener = screen.getByRole("button", { name: "Flag" });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole("dialog") };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const typeNote = (value: string) => fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value } });
const posts = (calls: ReturnType<typeof stubApi>) => calls.filter((c) => c.method === "POST");

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("what the dialog names", () => {
  it.each<[FlagSource, string, string]>([
    [SESSION, "Flag this session", "alpha · fix/flake · Ended"],
    [MESSAGE, "Flag this message", "Assistant reply · 02:52"],
    [CHECKPOINT, "Flag this checkpoint", "Checkpoint · 07:50"],
  ])("names a %o source", (source, title, line) => {
    stubApi();
    const { dialog } = open(source);
    expect(within(dialog).getByRole("heading", { name: title })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Flaky widget test");
    expect(dialog).toHaveTextContent(line);
  });

  it("names a note and says why Hand over is not offered", () => {
    stubApi();
    const { dialog } = open(NOTE);
    expect(dialog).toHaveTextContent("Check the changelog");
    expect(dialog).toHaveTextContent("Note by you · Thought");
    expect(screen.queryByRole("radio", { name: /Hand over/ })).toBeNull();
    expect(dialog).toHaveTextContent("Hand over is not offered: a note has no work to pause.");
  });

  it.each<[LiveStatus, string]>([
    ["working", "A turn is running. Wait until it ends."],
    ["needs-you", "Answer the question first."],
  ])("shows Hand over as off for a %s session", (status, reason) => {
    stubApi();
    open({ ...SESSION, session: session(status) });
    const radio = screen.getByRole("radio", { name: /Hand over/ });
    expect(radio).toBeDisabled();
    expect(radio.closest("label")).toHaveTextContent(reason);
  });

  it("sends a Your turn session from Hand over straight to the token estimate", async () => {
    const calls = stubApi();
    const { dialog } = open({ ...SESSION, session: session("your-turn") });
    choose(/Hand over/);
    press("Review estimate…");
    await waitFor(() => expect(dialog).toHaveTextContent("14,200"));
    expect(posts(calls)).toHaveLength(1);
  });

  it("offers no Hand over to a Handed over session", () => {
    stubApi();
    open({ ...SESSION, session: session("handed-over") });
    expect(screen.queryByRole("radio", { name: /Hand over/ })).toBeNull();
  });
});

describe("choosing and saving", () => {
  it("keeps the save button off until a choice is made", () => {
    const calls = stubApi();
    const { dialog } = open(SESSION);
    expect(screen.getByRole("button", { name: "Save flag" })).toBeDisabled();
    expect(dialog).toHaveTextContent("Choose Fix later, Bookmark or Hand over first.");
    expect(posts(calls)).toHaveLength(0);
  });

  it("keeps the point and the note through a change of choice", () => {
    stubApi();
    const { dialog } = open(MESSAGE);
    typeNote("Start from the port check.");
    for (const kind of [/Fix later/, /Bookmark/, /Fix later/]) choose(kind);
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("Start from the port check.");
    expect(dialog).toHaveTextContent("The retry hides the timeout.");
    expect(dialog).toHaveTextContent("Flaky widget test");
  });

  it("returns the focus to the opening button after Escape, having saved nothing", () => {
    const calls = stubApi();
    const { opener, dialog } = open(SESSION);
    typeNote("half a thought");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    expect(posts(calls)).toHaveLength(0);
  });

  it.each<[FlagSource, string, Record<string, unknown>]>([
    [SESSION, "/api/follow-ups", { session_id: "mock-1", kind: "fix-later", note: "why" }],
    [MESSAGE, "/api/sessions/mock-1/message-flags", { index: 7, kind: "fix-later", note: "why" }],
    [CHECKPOINT, "/api/sessions/mock-1/checkpoint-flags", { checkpoint_id: 3, kind: "fix-later", note: "why" }],
    [NOTE, "/api/notes/5/flag", { kind: "fix-later", note: "why" }],
  ])("saves a %o source on its own route", async (source, url, body) => {
    const calls = stubApi();
    open(source);
    choose(/Fix later/);
    typeNote("why");
    press("Save for later");
    expect(await screen.findByRole("heading", { name: "Saved for later" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("The follow-up is Waiting.");
    expect(posts(calls)).toEqual([{ url, method: "POST", body }]);
  });

  it("sends a note of 500 characters whole, and a Started row as started", async () => {
    const calls = stubApi();
    open({ ...CHECKPOINT, checkpointId: null, label: "Started" });
    choose(/Bookmark/);
    typeNote("x".repeat(500));
    press("Save bookmark");
    expect(await screen.findByRole("heading", { name: "Bookmark saved" })).toBeInTheDocument();
    expect(posts(calls)[0].body).toEqual({ started: true, kind: "bookmark", note: "x".repeat(500) });
  });

  it("opens the saved item in the Follow-ups list", async () => {
    stubApi();
    open(SESSION);
    choose(/Bookmark/);
    press("Save bookmark");
    fireEvent.click(await screen.findByRole("button", { name: "View in Follow-ups" }));
    expect(screen.getByTestId("search")).toHaveTextContent(/^\?view=followups$/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open when the server does not answer, and Try again sends the same choice and note", async () => {
    const api: Api = { saveFails: "offline" };
    const calls = stubApi(api);
    open(SESSION);
    choose(/Fix later/);
    typeNote("keep me");
    press("Save for later");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. The Ledger could not be reached.");
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("keep me");
    expect(screen.getByRole("radio", { name: /Fix later/ })).toBeChecked();
    api.saveFails = null;
    press("Try again");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(posts(calls).map((c) => c.body)).toEqual([posts(calls)[0].body, posts(calls)[0].body]);
  });

  it("says why the server refused", async () => {
    stubApi({ saveFails: "conflict" });
    open(MESSAGE);
    choose(/Bookmark/);
    press("Save bookmark");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. This message is already flagged. Your note is kept.");
  });
});

describe("the dialog's tooltips", () => {
  it("describes each button with the design's words", async () => {
    stubApi();
    open(SESSION);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAccessibleDescription("Closes this without changing anything.");
    choose(/Fix later/);
    expect(screen.getByRole("button", { name: "Save for later" })).toHaveAccessibleDescription("Saves it to Follow-ups as Waiting.");
    press("Save for later");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(screen.getByRole("button", { name: "Close" })).toHaveAccessibleDescription("Closes this. The follow-up stays in Follow-ups.");
    expect(screen.getByRole("button", { name: "View in Follow-ups" })).toHaveAccessibleDescription("Opens the list, where this item is Waiting.");
  });
});

describe("Fix later with a GitHub issue", () => {
  async function askForIssue() {
    choose(/Fix later/);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also create a GitHub issue/ }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Retry hides the timeout"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save and create GitHub issue" })).toBeEnabled());
  }

  it("drafts from the point, says who can see it, saves and names the issue", async () => {
    const calls = stubApi({ github: { url: ISSUE_URL } });
    const { dialog } = open(MESSAGE);
    await askForIssue();
    expect(dialog).toHaveTextContent("Anyone who can see the repo can see the issue.");
    expect(screen.getByLabelText("Repo")).toHaveValue("C:\\work\\alpha");
    press("Save and create GitHub issue");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(screen.getByRole("dialog")).toHaveTextContent("“Retry hides the timeout” is Waiting. GitHub issue #12 was created in alpha.");
    expect(posts(calls)[0]).toMatchObject({ url: "/api/follow-ups/draft", body: { note: "", session_id: "mock-1", message_index: 7 } });
    expect(posts(calls)[1].body).toMatchObject({ github_issue: { target_id: "t-alpha", title: "Retry hides the timeout", body: "## Body" } });
  });

  it("says both when GitHub refuses, and Try again creates only the issue", async () => {
    const calls = stubApi({ github: { error: "GitHub did not accept the sign-in." } });
    open(SESSION);
    await askForIssue();
    press("Save and create GitHub issue");
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved to Follow-ups. GitHub issue not created: GitHub did not accept the sign-in.");
    expect(screen.getByRole("button", { name: "View in Follow-ups" })).toBeInTheDocument();
    press("Try again");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("GitHub issue #12 was created in alpha."));
    expect(posts(calls).filter((c) => c.url === "/api/follow-ups")).toHaveLength(1);
    expect(posts(calls).at(-1)).toMatchObject({ url: "/api/follow-ups/9/github-issue", body: { target_id: "t-alpha" } });
  });

  it("is not offered for a note or a Bookmark", () => {
    stubApi();
    open(NOTE);
    choose(/Fix later/);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("Hand over", () => {
  async function toEstimate(source: FlagSource = MESSAGE) {
    const shown = open(source);
    choose(/Hand over/);
    typeNote("Start here.");
    press("Review estimate…");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("14,200"));
    return shown;
  }

  it("shows the estimate with the note and the point, and Cancel runs nothing", async () => {
    const calls = stubApi();
    await toEstimate();
    expect(screen.getByRole("heading", { name: "Write a handover note?" })).toBeInTheDocument();
    expect(posts(calls)).toEqual([
      { url: "/api/sessions/mock-1/handover/estimate", method: "POST", body: { note: "Start here.", point: { message_index: 7 } } },
    ]);
    press("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(calls)).toHaveLength(1);
  });

  it("says the handover takes the whole session", () => {
    stubApi();
    const { dialog } = open(CHECKPOINT);
    choose(/Hand over/);
    expect(dialog).toHaveTextContent("Hands over the whole session, not only this checkpoint.");
  });

  it("runs after the confirmation and says the handover was saved", async () => {
    const api: Api = { run: { action: "handover", state: "running", model: "sonnet" } };
    const calls = stubApi(api);
    await toEstimate();
    press("Write handover");
    expect(await screen.findByRole("heading", { name: "Writing the handover note…" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("You can leave this page.");
    expect(posts(calls).at(-1)?.body).toEqual({ confirmed: true, note: "Start here.", point: { message_index: 7 } });
    api.run = { action: "handover", state: "done", model: "sonnet", result: { follow_up: { id: 14, title: "t", status: "waiting" } } };
    expect(await screen.findByRole("heading", { name: "Handover saved" }, { timeout: 5000 })).toBeInTheDocument();
  }, 10_000);

  it("says Not written when the server was restarted, and Try again shows the estimate", async () => {
    const calls = stubApi({ run: null });
    await toEstimate(SESSION);
    press("Write handover");
    expect(await screen.findByRole("heading", { name: "Not written" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The Ledger was restarted while Claude was writing.");
    press("Try again");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("14,200"));
    expect(calls.filter((c) => c.url.endsWith("/handover/write"))).toHaveLength(1);
  });

  it("can be closed while Claude writes", async () => {
    stubApi({ run: { action: "handover", state: "running", model: "sonnet" } });
    await toEstimate(SESSION);
    press("Write handover");
    await screen.findByRole("heading", { name: "Writing the handover note…" });
    press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says Not written with the reason, and Try again shows the estimate again", async () => {
    const calls = stubApi({ run: { action: "handover", state: "failed", model: "sonnet", error: "Claude did not answer (timeout)" } });
    await toEstimate(SESSION);
    press("Write handover");
    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toHaveTextContent(
      "The handover note was not written: Claude did not answer. Nothing was saved.",
    );
    press("Try again");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("14,200"));
    expect(calls.filter((c) => c.url.endsWith("/handover/estimate"))).toHaveLength(2);
    expect(calls.filter((c) => c.url.endsWith("/handover/write"))).toHaveLength(1);
  });

  it("shows why the server refuses the estimate", async () => {
    stubApi({ estimate: { status: 409, body: { detail: "This message is already flagged." } } });
    open(MESSAGE);
    choose(/Hand over/);
    press("Review estimate…");
    expect(await screen.findByRole("alert")).toHaveTextContent("This message is already flagged.");
  });
});

describe("the drawn details", () => {
  const icon = (element: Element) => element.querySelector("svg");

  it("draws Cancel as the quiet button", () => {
    stubApi();
    const { dialog } = open(SESSION);
    expect(dialog.className).toMatch(/drawn/);
    expect(screen.getByRole("button", { name: "Cancel" }).className).toMatch(/quiet/);
  });

  it("quotes a flagged message and no other source", () => {
    stubApi();
    expect(open(MESSAGE).dialog).toHaveTextContent("“The retry hides the timeout.”");
    cleanup();
    expect(open(CHECKPOINT).dialog).not.toHaveTextContent("“");
  });

  it("moves the focus to each new step, and leaves a field being typed in alone", async () => {
    const api: Api = { saveFails: "offline" };
    stubApi(api);
    open(MESSAGE);
    choose(/Fix later/);
    const field = screen.getByLabelText("Note (optional)");
    field.focus();
    typeNote("keep me");
    expect(field).toHaveFocus();
    // A real click moves the focus to the button; fireEvent does not.
    screen.getByRole("button", { name: "Save for later" }).focus();
    press("Save for later");
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(icon(alert)).not.toBeNull();
    api.saveFails = null;
    press("Try again");
    const heading = await screen.findByRole("heading", { name: "Saved for later" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole("dialog")).toHaveTextContent("“keep me” is Waiting.");
    expect(icon(screen.getByText(/Carry on with your work/).closest("p")!)).not.toBeNull();
  });

  it("moves the focus to the estimate, the running message and the failure", async () => {
    stubApi({ run: { action: "handover", state: "failed", model: "sonnet", error: "Claude did not answer (timeout)" } });
    open(MESSAGE);
    choose(/Hand over/);
    expect(icon(screen.getByText("Hands over the whole session").closest("p")!)).not.toBeNull();
    press("Review estimate…");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Write a handover note?" })).toHaveFocus());
    await waitFor(() => expect(screen.getByRole("button", { name: "Write handover" })).toBeEnabled());
    press("Write handover");
    const alert = await screen.findByRole("alert", undefined, { timeout: 5000 });
    await waitFor(() => expect(alert).toHaveFocus());
    expect(icon(alert)).not.toBeNull();
  }, 10_000);

  it("moves the focus to the running message", async () => {
    stubApi({ run: { action: "handover", state: "running", model: "sonnet" } });
    open(SESSION);
    choose(/Hand over/);
    press("Review estimate…");
    await waitFor(() => expect(screen.getByRole("button", { name: "Write handover" })).toBeEnabled());
    press("Write handover");
    await waitFor(() => expect(screen.getByText(/Claude is reading/)).toHaveFocus());
  });

  it("moves the focus to GitHub's refusal, with its icon", async () => {
    stubApi({ github: { error: "GitHub did not accept the sign-in." } });
    open(SESSION);
    choose(/Fix later/);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also create a GitHub issue/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save and create GitHub issue" })).toBeEnabled());
    press("Save and create GitHub issue");
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(icon(alert)).not.toBeNull();
  });
});

describe("a dialog opened for a handover", () => {
  function openWith(props: Partial<Parameters<typeof FlagDialog>[0]>, source: FlagSource = SESSION) {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <FlagDialog source={source} onClose={() => {}} {...props} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return screen.getByRole("dialog");
  }

  it("has Hand over chosen with the given note, and sends the given point", async () => {
    const calls = stubApi();
    const dialog = openWith({ initialChoice: "handover", initialNote: "Start here.", initialPoint: { message_index: 7 } });

    expect(screen.getByRole("radio", { name: /Hand over/ })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Note (optional)" })).toHaveValue("Start here.");
    expect(dialog).toHaveTextContent("Hands over the whole session, not only this message.");
    fireEvent.click(screen.getByRole("button", { name: "Review estimate…" }));

    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith("/handover/estimate"))?.body).toEqual({ note: "Start here.", point: { message_index: 7 } }),
    );
  });

  it("chooses nothing when Hand over is off", () => {
    stubApi();
    openWith({ initialChoice: "handover" }, { ...SESSION, session: session("needs-you") });

    expect(screen.getByRole("radio", { name: /Hand over/ })).not.toBeChecked();
  });
});

describe("as a sheet on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("opens, closes with the header's close control and gives the focus back", () => {
    stubApi();
    const { opener } = open(NOTE);
    press("Close dialog");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("a save that fails twice", () => {
  it("gives the message the focus both times", async () => {
    stubApi({ saveFails: "offline" });
    open(NOTE);
    choose(/Fix later/);
    for (const name of ["Save for later", "Try again"]) {
      press(name);
      await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
      screen.getByRole("button", { name: "Cancel" }).focus();
    }
  });
});

const LINKS = "Link existing issues (optional)";
const linkInput = () => screen.getByRole("textbox", { name: LINKS });
const typeLinks = (value: string) => fireEvent.change(linkInput(), { target: { value } });
const linkGroup = () => screen.getByRole("group", { name: LINKS });
const announced = () => within(linkGroup()).getByRole("status");
const removes = () => screen.queryAllByRole("button", { name: /^Remove / });
const flags = (calls: ReturnType<typeof stubApi>) => posts(calls).filter((c) => c.url !== "/api/issue-links/read");

async function addLinks(value: string, count: number) {
  typeLinks(value);
  press("Add");
  await waitFor(() => expect(removes()).toHaveLength(count));
}

describe("linking existing issues", () => {
  it.each<[string, FlagSource]>([
    ["a session", SESSION],
    ["a message", MESSAGE],
    ["a checkpoint", CHECKPOINT],
    ["a note", NOTE],
  ])("offers the field for %s, for Fix later and Bookmark", (_, source) => {
    stubApi();
    open(source);
    expect(screen.queryByRole("group", { name: LINKS })).toBeNull();
    for (const kind of [/Fix later/, /Bookmark/]) {
      choose(kind);
      expect(linkInput()).toBeInTheDocument();
    }
  });

  it("sends the session's project and names its repo in the hint", async () => {
    const calls = stubApi();
    open(SESSION);
    choose(/Fix later/);
    await waitFor(() =>
      expect(linkInput()).toHaveAccessibleDescription(
        "A GitHub or GitLab issue link, or a number such as #123 for alice/mock-app. Status is checked later, only when you ask.",
      ),
    );
    expect(calls.some((c) => c.url === "/api/issue-repo?project=alpha")).toBe(true);
    await addLinks("#12", 1);
    expect(posts(calls)[0].body).toEqual({ text: "#12", project: "alpha", linked: [] });
  });

  it("asks for full links for a note without a session, which has no project", async () => {
    const calls = stubApi();
    open(NOTE);
    choose(/Bookmark/);
    expect(linkInput()).toHaveAccessibleDescription("A full GitHub or GitLab issue link. Status is checked later, only when you ask.");
    await addLinks(APP_12.url, 1);
    expect(posts(calls)[0].body).toMatchObject({ project: "" });
    expect(calls.some((c) => c.url.startsWith("/api/issue-repo"))).toBe(false);
  });

  it("is not offered for Hand over, and keeps its issues and text through a change of choice", async () => {
    const calls = stubApi();
    open(MESSAGE);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    typeLinks("half typed");
    choose(/Hand over/);
    expect(screen.queryByRole("group", { name: LINKS })).toBeNull();
    press("Review estimate…");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("14,200"));
    expect(posts(calls).at(-1)?.body).toEqual({ point: { message_index: 7 } });
    expect(posts(calls).filter((c) => c.url === "/api/issue-links/read")).toHaveLength(1);
    cleanup();

    open(MESSAGE);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    typeLinks("half typed");
    choose(/Hand over/);
    choose(/Bookmark/);
    expect(removes()).toHaveLength(1);
    expect(linkInput()).toHaveValue("half typed");
  });

  it("adds several at once, announces them and empties the field", async () => {
    stubApi();
    open(SESSION);
    choose(/Fix later/);
    await addLinks(`${APP_12.url}, ${API_45.url}`, 2);
    expect(linkInput()).toHaveValue("");
    expect(linkGroup()).toHaveTextContent("GitHub · alice/mock-app #12");
    expect(linkGroup()).toHaveTextContent("GitLab · gitlab.example.com/bob/mock-api #45");
    expect(announced()).toHaveTextContent(
      "Added GitHub alice/mock-app #12, GitLab gitlab.example.com/bob/mock-api #45. 2 linked.",
    );
  });

  it("keeps a refused entry with its reason until the user types, and adds the valid ones", async () => {
    stubApi();
    open(SESSION);
    choose(/Fix later/);
    await addLinks(`mock-api/45 ${APP_12.url}`, 1);
    expect(linkInput()).toHaveValue("mock-api/45");
    expect(linkInput()).toHaveAttribute("aria-invalid", "true");
    expect(within(linkGroup()).getByRole("alert")).toHaveTextContent(NOT_AN_ISSUE);
    expect(linkInput().getAttribute("aria-describedby")?.split(" ")).toHaveLength(2);
    expect(linkInput()).toHaveAccessibleDescription(expect.stringContaining(NOT_AN_ISSUE));
    typeLinks("mock-api/4");
    expect(within(linkGroup()).queryByRole("alert")).toBeNull();
    expect(linkInput()).toHaveAttribute("aria-invalid", "false");
  });

  it("refuses an issue added already", async () => {
    stubApi();
    open(SESSION);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    typeLinks("#12");
    press("Add");
    expect(await within(linkGroup()).findByRole("alert")).toHaveTextContent("GitHub alice/mock-app #12 is already added.");
    expect(linkInput()).toHaveValue("#12");
    expect(removes()).toHaveLength(1);
  });

  it("adds on Enter without saving", async () => {
    const calls = stubApi();
    open(SESSION);
    choose(/Fix later/);
    typeLinks(APP_12.url);
    expect(fireEvent.keyDown(linkInput(), { key: "Enter" })).toBe(false);
    await waitFor(() => expect(announced()).toHaveTextContent("Added GitHub alice/mock-app #12. 1 linked."));
    expect(screen.getByRole("heading", { name: "Flag this session" })).toBeInTheDocument();
    expect(flags(calls)).toHaveLength(0);
  });

  it("gives the focus to the next Remove, and to the field after the last one", async () => {
    stubApi();
    open(SESSION);
    choose(/Fix later/);
    await addLinks(`${APP_12.url} ${API_45.url}`, 2);
    press("Remove GitHub issue alice/mock-app #12");
    expect(announced()).toHaveTextContent("Removed GitHub alice/mock-app #12.");
    const next = screen.getByRole("button", { name: "Remove GitLab issue gitlab.example.com/bob/mock-api #45" });
    expect(next).toHaveFocus();
    fireEvent.click(next);
    expect(removes()).toHaveLength(0);
    expect(linkInput()).toHaveFocus();
  });

  it("keeps the text and says the Ledger could not be reached", async () => {
    stubApi({ readFails: true });
    open(SESSION);
    choose(/Fix later/);
    typeLinks(APP_12.url);
    press("Add");
    expect(await within(linkGroup()).findByRole("alert")).toHaveTextContent("The Ledger could not be reached.");
    expect(linkInput()).toHaveValue(APP_12.url);
  });
});

describe("saving with linked issues", () => {
  it.each<[FlagSource, string]>([
    [SESSION, "/api/follow-ups"],
    [MESSAGE, "/api/sessions/mock-1/message-flags"],
    [CHECKPOINT, "/api/sessions/mock-1/checkpoint-flags"],
    [NOTE, "/api/notes/5/flag"],
  ])("sends the added issues and the text left in the field of %o", async (source, url) => {
    const calls = stubApi();
    open(source);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    typeLinks(API_45.url);
    press("Save for later");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(flags(calls).map((c) => c.url)).toEqual([url]);
    expect(flags(calls)[0].body).toMatchObject({ issue_links: [APP_12.url, API_45.url] });
  });

  it("saves nothing when the text is refused, and puts the focus on the field", async () => {
    const calls = stubApi();
    open(SESSION);
    choose(/Fix later/);
    typeLinks("mock-api/45");
    screen.getByRole("button", { name: "Save for later" }).focus();
    press("Save for later");
    await waitFor(() => expect(linkInput()).toHaveFocus());
    expect(within(linkGroup()).getByRole("alert")).toHaveTextContent(NOT_AN_ISSUE);
    expect(flags(calls)).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save for later" })).toBeEnabled());
  });

  it("keeps the issues after a failed save, and Try again sends the same ones", async () => {
    const api: Api = { saveFails: null };
    const calls = stubApi(api);
    open(SESSION);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    api.saveFails = "conflict";
    press("Save for later");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved.");
    expect(removes()).toHaveLength(1);
    api.saveFails = null;
    press("Try again");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(flags(calls)).toHaveLength(2);
    expect(flags(calls)[1].body).toEqual(flags(calls)[0].body);
    expect(flags(calls)[1].body).toMatchObject({ issue_links: [APP_12.url] });
  });

  it("saves once on a double click", async () => {
    const calls = stubApi();
    open(SESSION);
    choose(/Fix later/);
    typeLinks(APP_12.url);
    const save = screen.getByRole("button", { name: "Save for later" });
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(posts(calls).map((c) => c.url)).toEqual(["/api/issue-links/read", "/api/follow-ups"]);
  });
});

describe("the repo of a new issue", () => {
  const OTHER: FlagSource = { ...SESSION, session: { ...session(), project: "gamma" } };
  const wantIssue = async () => {
    choose(/Fix later/);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also create a GitHub issue/ }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Retry hides the timeout"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save and create GitHub issue" })).toBeEnabled());
  };

  it("starts at the project's own, with no placeholder", async () => {
    stubApi();
    open(SESSION);
    await wantIssue();
    expect(screen.getByLabelText("Repo")).toHaveValue("C:\\work\\alpha");
    expect(screen.queryByRole("option", { name: "Choose a repo" })).toBeNull();
  });

  it.each([
    ["no repo", { repo: null }],
    ["a GitLab repo", { repo: "gitlab.example.com/bob/mock-api", repoProvider: "gitlab" as const }],
  ])("is not chosen for a project with %s", async (_, api) => {
    stubApi(api);
    open(SESSION);
    await wantIssue();
    await waitFor(() => expect(screen.getByLabelText("Repo")).toHaveValue(""));
  });

  it("has to be chosen when the project has none, and nothing is saved until then", async () => {
    const calls = stubApi({ repo: null });
    open(OTHER);
    await wantIssue();
    const select = screen.getByLabelText("Repo");
    expect(select).toHaveValue("");
    expect(screen.getByRole("option", { name: "Choose a repo" })).toBeInTheDocument();
    press("Save and create GitHub issue");
    await waitFor(() => expect(select).toHaveFocus());
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a repo.");
    expect(select).toHaveAccessibleDescription("Choose a repo.");
    expect(flags(calls).filter((c) => c.url === "/api/follow-ups")).toHaveLength(0);

    fireEvent.change(select, { target: { value: "C:\\work\\beta" } });
    expect(screen.queryByRole("alert")).toBeNull();
    press("Save and create GitHub issue");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(posts(calls).at(-1)?.body).toMatchObject({ github_issue: { target_id: "t-beta" } });
  });
});

describe("the saved step with linked issues", () => {
  const next = "Carry on with your work. Open the follow-up in Follow-ups when you want to check its issues.";

  async function saveWith(links: string, kind: RegExp, button: string, count: number) {
    open(SESSION);
    choose(kind);
    if (count) await addLinks(links, count);
    press(button);
    await screen.findByRole("heading", { name: /^(Saved for later|Bookmark saved)$/ });
    return screen.getByRole("dialog");
  }

  it("says nothing about issues when none is linked", async () => {
    stubApi();
    const dialog = await saveWith("", /Fix later/, "Save for later", 0);
    expect(dialog).not.toHaveTextContent("linked.");
    expect(dialog).toHaveTextContent("press Continue.");
  });

  it.each<[string, number, string]>([
    [APP_12.url, 1, "1 issue is linked."],
    [`${APP_12.url} ${API_45.url}`, 2, "2 issues are linked."],
  ])("counts %s", async (links, count, line) => {
    stubApi();
    const dialog = await saveWith(links, /Fix later/, "Save for later", count);
    expect(dialog).toHaveTextContent(`The follow-up is Waiting. ${line}`);
    expect(dialog).toHaveTextContent(next);
  });

  it("counts a bookmark's issues", async () => {
    stubApi();
    const dialog = await saveWith(APP_12.url, /Bookmark/, "Save bookmark", 1);
    expect(dialog).toHaveTextContent("1 issue is linked.");
    expect(dialog).toHaveTextContent(next);
  });

  it.each<[string, Api["github"], string]>([
    ["created", { url: ISSUE_URL }, "GitHub issue #12 was created in alpha. 1 issue is linked."],
    ["refused", { error: "GitHub did not accept the sign-in." }, "is Waiting. 1 issue is linked."],
  ])("counts the linked issue beside a %s one", async (_, github, line) => {
    stubApi({ github });
    open(SESSION);
    choose(/Fix later/);
    await addLinks(APP_12.url, 1);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also create a GitHub issue/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save and create GitHub issue" })).toBeEnabled());
    press("Save and create GitHub issue");
    await screen.findByRole("heading", { name: "Saved for later" });
    expect(screen.getByRole("dialog")).toHaveTextContent(line);
  });
});
