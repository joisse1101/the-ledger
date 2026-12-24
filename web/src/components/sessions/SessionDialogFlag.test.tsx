import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { SessionDialog } from "./SessionDialog";

function stubApi(isLocal: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: isLocal, remote_mode: { enabled: false } });
      if (input === "/api/sessions/mock-1") {
        return respond({
          session_id: "mock-1", live: false, recap: null, readable: false, detail: null, parent: null, subagents: [], children: [],
          total_with_children: null, status: "needs-you", status_label: "Needs you",
          handover: {
            created_at: "2026-12-15T03:12:00Z", pointer: "h.md", follow_up: { id: 9, title: "Fix rounding", status: "waiting" },
            follow_up_error: "",
          },
        });
      }
      return respond({});
    }),
  );
}

function show() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <SessionDialog sessionId="mock-1" onClose={() => {}} onOpenSession={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("Continue on the session card", () => {
  it("opens the continue dialog for the handover's follow-up", async () => {
    stubApi(true);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.getByRole("dialog", { name: "Continue: Fix rounding" })).toHaveTextContent("follow-up FU-9");
  });
});

describe("Flag on the session card", () => {
  it("opens the flag dialog for the session and its status", async () => {
    stubApi(true);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Flag" }));
    const dialog = screen.getByRole("dialog", { name: "Flag this session" });
    expect(dialog).toHaveTextContent("Needs you");
    expect(screen.getByRole("radio", { name: /Hand over/ })).toBeDisabled();
  });

  it("is not there on another device", async () => {
    stubApi(false);
    show();
    await screen.findByText("Couldn't read this session's transcript.");
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
  });
});
