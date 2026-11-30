import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { ViewportClass } from "../hooks/useViewportClass";
import { Nav } from "./Nav";

function stubMeta(enabled: boolean, isLocal = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            refreshed_at: null,
            is_local: isLocal,
            remote_mode: { enabled, expires_at: null, state: enabled ? "ready" : "off", step: null, reason: null },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ),
  );
}

function renderNav(viewport: ViewportClass = "wide") {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Nav viewport={viewport} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Nav", () => {
  it("hides the Files page while Remote mode is off", async () => {
    stubMeta(false);
    renderNav();

    await screen.findByRole("link", { name: "Overview" });
    expect(screen.queryByRole("link", { name: "Files" })).not.toBeInTheDocument();
  });

  it("shows the Files page while Remote mode is on", async () => {
    stubMeta(true);
    renderNav();

    expect(await screen.findByRole("link", { name: "Files" })).toHaveAttribute("href", "/files");
  });

  it("shows Settings to a browser on the machine running the app, with or without Remote mode", async () => {
    for (const remote of [false, true]) {
      stubMeta(remote, true);
      const { unmount } = renderNav();

      expect(await screen.findByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
      unmount();
    }
  });

  it("shows Terminals on the machine running the app even with Remote mode off", async () => {
    stubMeta(false, true);
    renderNav();

    expect(await screen.findByRole("link", { name: "Terminals" })).toHaveAttribute("href", "/terminals");
  });

  it("shows Terminals on another device only while Remote mode is on", async () => {
    stubMeta(false, false);
    const { unmount } = renderNav();
    await screen.findByRole("link", { name: "Overview" });
    expect(screen.queryByRole("link", { name: "Terminals" })).not.toBeInTheDocument();
    unmount();

    stubMeta(true, false);
    renderNav();
    expect(await screen.findByRole("link", { name: "Terminals" })).toBeInTheDocument();
  });

  it("leaves out the Projects and Sessions pages at narrow width", async () => {
    stubMeta(false);
    renderNav("narrow");

    await screen.findByRole("link", { name: "Overview" });
    expect(screen.queryByRole("link", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sessions" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Live" })).toHaveAttribute("href", "/");
  });

  it("shows the Projects and Sessions pages at medium and wide width", async () => {
    const names = {
      medium: { projects: "Projects", sessions: "Sessions" },
      wide: { projects: "Manage Projects", sessions: "Manage Sessions" },
    };
    for (const viewport of ["medium", "wide"] as const) {
      stubMeta(false);
      const { unmount } = renderNav(viewport);

      expect(await screen.findByRole("link", { name: names[viewport].projects })).toHaveAttribute("href", "/projects");
      expect(screen.getByRole("link", { name: names[viewport].sessions })).toHaveAttribute("href", "/sessions");
      unmount();
    }
  });

  it("hides Settings from any other device, with or without Remote mode", async () => {
    for (const remote of [false, true]) {
      stubMeta(remote, false);
      const { unmount } = renderNav();

      await screen.findByRole("link", { name: "Overview" });
      expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
      unmount();
    }
  });
});
