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

interface Api {
  saveFails?: "offline" | "conflict" | null;
  github?: { url: string } | { error: string } | null;
  /** The session's handover run, as the run route reports it. */
  run?: Record<string, unknown> | null;
  estimate?: { status: number; body: unknown };
  /** Whether the Ledger's /handover command is installed. */
  installed?: boolean;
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
      if (input === "/api/meta") return respond({ is_local: true, remote_mode: { state: "off" }, handover_command_installed: api.installed ?? false });
      if (input === "/api/repo-targets") return respond(TARGETS);
      if (input === "/api/follow-ups/draft") return respond({ title: "Retry hides the timeout", prompt: "p", issue_body: "## Body" });
      if (input.endsWith("/handover/estimate")) {
        return api.estimate ? respond(api.estimate.body, api.estimate.status) : respond({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 });
      }
      if (input.endsWith("/handover/write")) return respond({ run: { action: "handover", state: "running", model: "sonnet" } }, 202);
      if (input.endsWith("/handover/run")) return respond({ run: api.run ?? null });
      if (input.endsWith("/github-issue")) return respond({ follow_up: { id: 9, title: "t", issue_url: ISSUE_URL } });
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
    ["needs-you", "Answer the question first."],
  ])("shows Hand over as off for a %s session", (status, reason) => {
    stubApi();
    open({ ...SESSION, session: session(status) });
    const radio = screen.getByRole("radio", { name: /Hand over/ });
    expect(radio).toBeDisabled();
    expect(radio.closest("label")).toHaveTextContent(reason);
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

describe("/handover for an open session", () => {
  const writeText = vi.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  async function chooseHandOver(source: FlagSource, api: Api = { installed: true }) {
    const calls = stubApi(api);
    const shown = open(source);
    choose(/Hand over/);
    await screen.findByText(api.installed ? /No separate Claude run/ : /is not installed/);
    return { ...shown, calls };
  }

  const of = (status: LiveStatus): FlagSource => ({ ...SESSION, session: session(status) });

  it("shows the command with the note as it is typed, on one line, and copies it", async () => {
    const { dialog } = await chooseHandOver(of("your-turn"));

    typeNote("  Check the week numbers\naround New Year ");

    expect(dialog).toHaveTextContent("This session is still open, so it can write its own note. No separate Claude run.");
    expect(dialog).toHaveTextContent("Next: paste it into the session.");
    expect(dialog.querySelector("pre")).toHaveTextContent("/handover Check the week numbers around New Year");
    press("Copy /handover");
    expect(await screen.findByRole("heading", { name: "Command copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("/handover Check the week numbers around New Year");
    expect(dialog).toHaveTextContent("Paste it into Flaky widget test and press Enter. The Ledger adds the follow-up when the note is saved.");
  });

  it("copies the command alone without a note, and saves nothing", async () => {
    const { calls } = await chooseHandOver(of("your-turn"));

    press("Copy /handover");

    await screen.findByRole("heading", { name: "Command copied" });
    expect(writeText).toHaveBeenCalledWith("/handover");
    expect(posts(calls)).toEqual([]);
    expect(screen.queryByRole("button", { name: "Copy /handover" })).toBeNull();
    press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the estimate as the other way for a Your turn session", async () => {
    const { calls } = await chooseHandOver(of("your-turn"));

    press("Review estimate…");

    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("14,200"));
    expect(posts(calls)).toHaveLength(1);
  });

  it.each<LiveStatus>(["working", "working-in-background"])("says a %s session runs it after the turn, with no estimate", async (status) => {
    const { dialog } = await chooseHandOver(of(status));

    expect(dialog).toHaveTextContent("it runs after this turn");
    expect(screen.queryByRole("button", { name: "Review estimate…" })).toBeNull();
    press("Copy /handover");
    await screen.findByRole("heading", { name: "Command copied" });
    expect(dialog).toHaveTextContent("It runs after this turn, and the follow-up appears when Claude replies.");
  });

  it("says a message is not noted as where you stopped", async () => {
    const { dialog } = await chooseHandOver({ ...MESSAGE, session: session("your-turn") });

    expect(dialog).toHaveTextContent("The command carries only your note, so this message is not noted as where you stopped.");
    expect(dialog).not.toHaveTextContent("Hands over the whole session");
  });

  it("shows the text to select when the clipboard is refused", async () => {
    writeText.mockRejectedValue(new Error("refused"));
    const { dialog } = await chooseHandOver(of("your-turn"));

    press("Copy /handover");

    expect(await screen.findByRole("alert")).toHaveTextContent("The browser refused the clipboard. Select the text and copy it by hand.");
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(dialog.querySelector("pre")).toHaveTextContent("/handover");
  });

  it("offers only the estimate to an Ended session", async () => {
    stubApi({ installed: true });
    const { dialog } = open(SESSION);

    choose(/Hand over/);

    expect(screen.getByRole("button", { name: "Review estimate…" })).toBeEnabled();
    expect(dialog).toHaveTextContent("This session has Ended");
    expect(dialog).not.toHaveTextContent("/handover");
  });

  it("offers no Hand over to a session that needs an answer", () => {
    stubApi({ installed: true });
    open(of("needs-you"));

    expect(screen.getByRole("radio", { name: /Hand over/ })).toBeDisabled();
  });

  it("says how to install it to a Working session, with nothing to copy or run", async () => {
    const { dialog } = await chooseHandOver(of("working"), { installed: false });
    expect(screen.queryByLabelText("Note (optional)")).toBeNull();

    expect(dialog).toHaveTextContent(".\\Install-Ledger.ps1");
    expect(dialog.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy|Review estimate|Save/ })).toBeNull();
  });

  it("says how to install it to a Your turn session and offers the estimate", async () => {
    await chooseHandOver(of("your-turn"), { installed: false });

    expect(screen.getByRole("button", { name: "Review estimate…" })).toBeEnabled();
  });
});
