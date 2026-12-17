import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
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
            <Route path="terminals" element={<Outlet />}>
              <Route index element={<p>list</p>} />
              <Route path="devices" element={<p>devices</p>} />
              <Route path=":id" element={<p>conversation</p>} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const tabBar = () => screen.queryByRole("navigation");

afterEach(() => vi.unstubAllGlobals());

describe("the tab bar on a phone", () => {
  it("is hidden while a conversation is open", () => {
    renderShell("/terminals/s1", true);

    expect(screen.getByText("conversation")).toBeInTheDocument();
    expect(tabBar()).not.toBeInTheDocument();
  });

  it("is shown on the Terminals list", () => {
    renderShell("/terminals", true);

    expect(tabBar()).toBeInTheDocument();
  });

  it("is shown on the devices page, which is not a conversation", () => {
    renderShell("/terminals/devices", true);

    expect(tabBar()).toBeInTheDocument();
  });

  it("is not affected on a wide screen, where the nav is the top bar", () => {
    renderShell("/terminals/s1", false);

    expect(tabBar()).toBeInTheDocument();
  });
});
