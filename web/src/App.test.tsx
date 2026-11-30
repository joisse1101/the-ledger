import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { Outlet, MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./api/queryClient";
import { App } from "./App";

// The shell fetches its own data (server meta); leave it out so any fetch seen is a page's.
vi.mock("./components/AppShell", () => ({ AppShell: () => <Outlet /> }));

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
    ["/sessions", "Sessions", "Manage Sessions"],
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
});
