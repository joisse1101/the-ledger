import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopOnly } from "./DesktopOnly";

/** A matchMedia stub driven by a window width that a test can change. */
function stubWidth(initial: number) {
  let width = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => {
    const minWidth = Number(/min-width:\s*(\d+)px/.exec(query)?.[1]);
    return {
      get matches() {
        return width >= minWidth;
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
  });
  return (next: number) => {
    width = next;
    act(() => listeners.forEach((listener) => listener()));
  };
}

function renderGuarded() {
  return render(
    <MemoryRouter>
      <DesktopOnly title="Projects">
        <p>the page</p>
      </DesktopOnly>
    </MemoryRouter>,
  );
}

afterEach(() => vi.unstubAllGlobals());

function renderSessions(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <DesktopOnly title="Manage Sessions other than Follow-ups" followUps>
        <p>the page</p>
      </DesktopOnly>
    </MemoryRouter>,
  );
}

describe("DesktopOnly on the Sessions page", () => {
  it.each(["/sessions?view=followups", "/sessions?view=followups&followup=3", "/sessions?view=issues"])(
    "shows Follow-ups at narrow width (%s)",
    (url) => {
      stubWidth(390);
      renderSessions(url);

      expect(screen.getByText("the page")).toBeInTheDocument();
      expect(screen.queryByText(/desktop only/)).not.toBeInTheDocument();
    },
  );

  it.each(["/sessions", "/sessions?view=timeline"])("shows the notice with both ways on at %s", (url) => {
    stubWidth(390);
    renderSessions(url);

    expect(screen.getByRole("heading", { name: "Manage Sessions other than Follow-ups is desktop only" })).toBeInTheDocument();
    expect(screen.getByText("Reopen this page on a desktop to view it.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Live sessions" })).toHaveAttribute("href", "/");
    const open = screen.getByRole("link", { name: "Open Follow-ups" });
    expect(open).toHaveAttribute("href", "/sessions?view=followups");
    expect(open).toHaveAccessibleDescription("Opens your follow-ups.");
    expect(screen.queryByText("the page")).not.toBeInTheDocument();
  });

  it("shows the page when the window is widened", () => {
    const setWidth = stubWidth(390);
    renderSessions("/sessions?view=timeline");

    setWidth(1024);
    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(screen.queryByText(/desktop only/)).not.toBeInTheDocument();
  });
});

describe("DesktopOnly", () => {
  it("shows the notice instead of the page at narrow width", () => {
    stubWidth(390);
    renderGuarded();

    expect(screen.getByRole("heading", { name: "Projects is desktop only" })).toBeInTheDocument();
    expect(screen.getByText("Reopen this page on a desktop to view it.")).toBeInTheDocument();
    expect(screen.queryByText("the page")).not.toBeInTheDocument();
  });

  it("links the notice back to Live sessions", () => {
    stubWidth(390);
    renderGuarded();

    expect(screen.getByRole("link", { name: "Back to Live sessions" })).toHaveAttribute("href", "/");
  });

  it("shows the page at tablet width", () => {
    stubWidth(700);
    renderGuarded();

    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(screen.queryByText(/desktop only/)).not.toBeInTheDocument();
  });

  it("switches between the notice and the page when the width crosses 640 px", () => {
    const setWidth = stubWidth(390);
    renderGuarded();
    expect(screen.queryByText("the page")).not.toBeInTheDocument();

    setWidth(1200);
    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(screen.queryByText(/desktop only/)).not.toBeInTheDocument();

    setWidth(500);
    expect(screen.getByText(/desktop only/)).toBeInTheDocument();
  });
});
