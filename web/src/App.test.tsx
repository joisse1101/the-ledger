import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { Outlet, MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./api/queryClient";
import { App } from "./App";

// The shell fetches its own data (server meta); leave it out so any fetch seen is a page's.
vi.mock("./components/AppShell", () => ({ AppShell: () => <Outlet /> }));
vi.mock("./pages/LiveSessionsPage", () => ({ LiveSessionsPage: () => <p>live page</p> }));

/** A matchMedia stub for a window of the given width. */
function stubWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: width >= Number(/min-width:\s*(\d+)px/.exec(query)?.[1]),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("App", () => {
  it.each([
    ["/projects", "Projects", "Manage Projects"],
    ["/sessions", "Manage Sessions other than Follow-ups", "Manage Sessions"],
    ["/sessions?view=timeline", "Manage Sessions other than Follow-ups", "Manage Sessions"],
  ])("shows the notice, not the page or its data, at %s at narrow width", async (path, name, pageHeading) => {
    stubWidth(390);
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    renderAt(path);

    expect(screen.getByRole("heading", { name: `${name} is desktop only` })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: pageHeading })).not.toBeInTheDocument();
    await Promise.resolve();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens Follow-ups from the notice at narrow width, asking for nothing of the other views", async () => {
    stubWidth(390);
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const body = url === "/api/meta" ? { is_local: true, remote_mode: { enabled: false } } : { follow_ups: [] };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );

    renderAt("/sessions?view=timeline");
    fireEvent.click(screen.getByRole("link", { name: "Open Follow-ups" }));

    expect(await screen.findByRole("heading", { name: "Follow-ups 0" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "No follow-ups waiting" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Timeline" })).not.toBeInTheDocument();
    expect(screen.queryByText(/desktop only/)).not.toBeInTheDocument();
    expect([...new Set(urls)].sort()).toEqual(["/api/follow-ups", "/api/meta"]);
  });

  it.each(["/terminals", "/terminals/devices", "/terminals/s1"])("shows the Live page at the old address %s", (path) => {
    stubWidth(1440);

    renderAt(path);

    expect(screen.getByText("live page")).toBeInTheDocument();
  });
});
