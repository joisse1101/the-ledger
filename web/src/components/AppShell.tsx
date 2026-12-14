import { Outlet, useMatch } from "react-router-dom";
import { useServerProblem } from "../api/serverStatus";
import { useViewportClass } from "../hooks/useViewportClass";
import { useTheme } from "../theme/theme";
import { Brand, Nav } from "./Nav";
import { RefreshControl } from "./RefreshControl";
import { ServerBanner, SignInNeeded } from "./ServerBanner";
import { ThemeToggle } from "./ThemeToggle";

/** Header, navigation and the page. The navigation is a top bar on medium and wide
 *  screens and a bottom tab bar on narrow ones; the refresh control and theme toggle
 *  stay in the header in both. */
export function AppShell() {
  const viewport = useViewportClass();
  const { theme, toggle } = useTheme();
  const { problem, retry } = useServerProblem();
  // A conversation fills the phone screen: the tab bar is hidden and the view has a back arrow.
  // `useMatch` reads the address, so it works whether `:id` is a top-level route or a child of `terminals`.
  const sessionRoute = useMatch("/terminals/:id");
  const inSession = sessionRoute !== null && sessionRoute.params.id !== "devices";

  return (
    <div className="app" data-viewport={viewport} data-in-session={inSession ? "" : undefined}>
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          {viewport !== "narrow" && <Nav viewport={viewport} />}
          <span className="spacer" />
          <RefreshControl />
          <ThemeToggle theme={theme} onToggle={toggle} />
        </div>
      </header>
      <ServerBanner problem={problem} onRetry={retry} />
      <main className="content">{problem === "unauthorized" ? <SignInNeeded /> : <Outlet />}</main>
      {viewport === "narrow" && !inSession && <Nav viewport={viewport} />}
    </div>
  );
}
