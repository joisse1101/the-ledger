import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { OverviewPage } from "./OverviewPage";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function stubEmptyOverview() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/overview")) {
        return json({ range: "All time", empty: true, available_ranges: ["All time", "Today"] });
      }
      return json({});
    }),
  );
}

function renderPage() {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <OverviewPage />
    </QueryClientProvider>,
  );
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OverviewPage empty state", () => {
  it("keeps the plain message for all time", async () => {
    stubEmptyOverview();
    const client = renderPage();

    expect(await screen.findByText("No Claude session transcripts found.")).toBeInTheDocument();
    client.clear();
  });

  it("names the range and suggests a longer one when a shorter range has no sessions", async () => {
    stubEmptyOverview();
    const client = renderPage();
    await screen.findByText("No Claude session transcripts found.");

    fireEvent.click(screen.getByRole("radio", { name: "Today" }));

    expect(
      await screen.findByText("No sessions found for today. Pick a longer time range above."),
    ).toBeInTheDocument();
    client.clear();
  });
});
