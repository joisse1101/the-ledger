import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { NewSessionProvider } from "./NewSessionProvider";
import { TerminalsEmptyState } from "./TerminalsEmptyState";

vi.mock("../../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/queries")>()),
  useTerminalTargets: () => ({ data: { targets: [] }, isSuccess: true }),
}));

function renderEmpty() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <NewSessionProvider>
          <TerminalsEmptyState />
        </NewSessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("TerminalsEmptyState", () => {
  it("shows the heading and the sentence", () => {
    renderEmpty();

    expect(screen.getByRole("heading", { name: "No terminals yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Claude sessions you start here run on this PC. They keep going when you close this page."),
    ).toBeInTheDocument();
  });

  it("has a primary New session button that opens the dialog", () => {
    renderEmpty();

    const button = screen.getByRole("button", { name: "New session" });
    expect(button).toHaveClass("button-primary");
    fireEvent.click(button);

    expect(screen.getByRole("dialog", { name: "New session" })).toBeInTheDocument();
  });

  it("links to Manage Sessions", () => {
    renderEmpty();

    expect(screen.getByRole("link", { name: "Resume a past session in Manage Sessions" })).toHaveAttribute(
      "href",
      "/sessions",
    );
  });
});
