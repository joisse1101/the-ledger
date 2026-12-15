import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ServerBanner } from "../ServerBanner";
import { ConnectionBar } from "./ConnectionBar";

describe("ConnectionBar", () => {
  it("shows nothing while the link is live", () => {
    const { container } = render(<ConnectionBar link="live" caughtUp={false} onRetry={() => {}} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows Reconnecting with the reassurance line", () => {
    render(<ConnectionBar link="reconnecting" caughtUp={false} onRetry={() => {}} />);

    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("Reconnecting…");
    expect(bar).toHaveTextContent("Claude keeps working on the PC meanwhile.");
  });

  it("shows Reconnected. Caught up. once the link is live again", () => {
    render(<ConnectionBar link="live" caughtUp onRetry={() => {}} />);

    expect(screen.getByRole("status")).toHaveTextContent("Reconnected. Caught up.");
  });

  it("shows the panel with a Retry button that calls onRetry", () => {
    const onRetry = vi.fn();
    render(<ConnectionBar link="unreachable" caughtUp={false} onRetry={onRetry} />);

    expect(screen.getByText("Can't reach this PC")).toBeInTheDocument();
    expect(
      screen.getByText("It may be asleep or turned off. Your sessions keep their history, and anything running there carries on."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("prefers the unreachable panel over the caught-up bar", () => {
    render(<ConnectionBar link="unreachable" caughtUp onRetry={() => {}} />);

    expect(screen.queryByText(/Caught up/)).not.toBeInTheDocument();
  });

  it("appears independently of the server banner", () => {
    render(
      <>
        <ServerBanner problem="unreachable" onRetry={() => {}} />
        <ConnectionBar link="live" caughtUp={false} onRetry={() => {}} />
      </>,
    );

    expect(screen.getByText(/Can't reach the server/)).toBeInTheDocument();
    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
  });

  it("shows both the server banner and the panel when both are lost", () => {
    render(
      <>
        <ServerBanner problem="unreachable" onRetry={() => {}} />
        <ConnectionBar link="unreachable" caughtUp={false} onRetry={() => {}} />
      </>,
    );

    expect(screen.getByText(/Can't reach the server/)).toBeInTheDocument();
    expect(screen.getByText("Can't reach this PC")).toBeInTheDocument();
  });
});
