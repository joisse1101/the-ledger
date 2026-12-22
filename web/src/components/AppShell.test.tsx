import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { AppShell } from "./AppShell";

function renderShell(path: string, narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            instance: { role: "dev", version: null, commit: null },
            refreshed_at: null,
            is_local: true,
            remote_mode: { enabled: false, expires_at: null, state: "off", step: null, reason: null },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ),
  );
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="overview" element={<p>overview</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("the tab bar on a phone", () => {
  it("is shown on every page, since no page takes the whole screen", () => {
    renderShell("/overview", true);

    expect(screen.getByText("overview")).toBeInTheDocument();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });

  it("is not affected on a wide screen, where the nav is the top bar", () => {
    renderShell("/overview", false);

    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});
