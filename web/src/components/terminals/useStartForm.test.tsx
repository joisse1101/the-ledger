import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { NewSessionSheet } from "./NewSessionSheet";
import { useStartForm } from "./useStartForm";

// jsdom has no IndexedDB: an empty in-memory stand-in for the device key store.
vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const meta = vi.hoisted(() => ({ isLocal: true }));
vi.mock("../../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/queries")>()),
  useMeta: () => ({ data: { is_local: meta.isLocal } }),
}));

const TARGETS = [
  { id: "t1", label: "mock-shop", kind: "project", path: "C:\\mock-shop", project_path: "C:\\mock-shop", has_live_session: false },
];
let calls: { url: string; body: unknown }[];

function Sheet() {
  const form = useStartForm({ labeled: true, enabled: true });
  return (
    <NewSessionSheet onClose={() => {}} startButton={form.startButton}>
      {form.fields}
      {form.messages}
    </NewSessionSheet>
  );
}

beforeEach(() => {
  meta.isLocal = true;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      const body = url === "/api/terminals/targets" ? { targets: TARGETS } : { id: "new1" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderSheet() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Sheet />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByRole("option", { name: "mock-shop" })).toBeInTheDocument());
}

describe("start form in the phone sheet", () => {
  it("has the same fields as the dialog, with Auto-approve on the PC", async () => {
    await renderSheet();

    expect(screen.getByLabelText("Project")).toBeInTheDocument();
    expect(screen.getByLabelText("Worktree")).toHaveDisplayValue("Project folder");
    const askBefore = screen.getByRole("radiogroup", { name: "Ask before" });
    const names = within(askBefore).getAllByRole("radio").map((radio) => radio.textContent);
    expect(names).toEqual(["Ask each time", "Accept edits", "Plan only", "Auto-approve"]);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Continue" })).toBeNull();
  });

  it("hides Auto-approve when the page is not on the PC", async () => {
    meta.isLocal = false;
    await renderSheet();

    const askBefore = screen.getByRole("radiogroup", { name: "Ask before" });
    const names = within(askBefore).getAllByRole("radio").map((radio) => radio.textContent);
    expect(names).toEqual(["Ask each time", "Accept edits", "Plan only"]);
  });

  it("starts a new session with the chosen permission mode", async () => {
    await renderSheet();

    fireEvent.click(screen.getByRole("radio", { name: "Accept edits" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => expect(calls.some((call) => call.url === "/api/terminals")).toBe(true));
    expect(calls.find((call) => call.url === "/api/terminals")?.body).toEqual({
      target_id: "t1",
      mode: "new",
      permission_mode: "acceptEdits",
    });
  });
});
