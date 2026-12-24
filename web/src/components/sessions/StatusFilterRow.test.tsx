import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StatusCounts } from "../../api/types";
import { DEFAULT_FILTERS } from "../../lib/sessionFilters";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { StatusFilterRow } from "./StatusFilterRow";

const COUNTS: StatusCounts = { all: 16, ongoing: 9, "handed-over": 2, ended: 5 };

describe("StatusFilterRow", () => {
  it("shows the four options with the number of sessions each holds", () => {
    render(<StatusFilterRow value="all" onChange={() => {}} counts={COUNTS} />);

    const group = screen.getByRole("radiogroup", { name: "Status" });
    const labels = [...group.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toEqual(["All 16", "Ongoing 9", "Handed over 2", "Ended 5"]);
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveAttribute("aria-checked", "true");
  });

  it("shows no numbers while the counts are loading", () => {
    render(<StatusFilterRow value="all" onChange={() => {}} />);

    expect(screen.getByRole("radio", { name: "Ended" })).toBeInTheDocument();
    expect(document.querySelector(".lgcount")).toBeNull();
  });

  it("reports the chosen status", () => {
    const onChange = vi.fn();
    render(<StatusFilterRow value="all" onChange={onChange} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("radio", { name: /^Handed over/ }));

    expect(onChange).toHaveBeenCalledWith("handed-over");
  });
});

describe("the Status row in the Filters bar", () => {
  const props = { filters: DEFAULT_FILTERS, onChange: () => {}, onClear: () => {}, projectOptions: [] };

  it("is visible while the panel is closed and is not inside the panel", () => {
    render(<SessionsFilterBar {...props} view="all" statusCounts={COUNTS} />);

    expect(screen.getByRole("button", { name: /^Filters/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("radiogroup", { name: "Status" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(screen.getAllByRole("radiogroup", { name: "Status" })).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Filters" }).querySelector('[role="radiogroup"][aria-label="Status"]')).toBeNull();
  });

  it("is absent on the Follow-ups view, which has its own rows", () => {
    render(<SessionsFilterBar {...props} view="followups" />);

    expect(screen.queryByRole("radiogroup", { name: "Status" })).toBeNull();
  });
});
