import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { RemoteOffScreen, UnpairedScreen } from "../components/terminals/AccessScreen";
import { NewSessionProvider } from "../components/terminals/NewSessionProvider";
import { SessionsDrawer } from "../components/terminals/SessionsDrawer";
import { SessionsRail } from "../components/terminals/SessionsRail";
import { SessionStripRail } from "../components/terminals/SessionStripRail";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useViewportClass } from "../hooks/useViewportClass";
import styles from "./Terminals.module.css";

/** The Terminals shell, by width. A desktop shows the sessions rail beside the right column; a tablet a
 *  slim strip of status dots (its menu button opens the rail as a drawer); a phone keeps the heading,
 *  the Sessions/Devices tabs and the page, and an open session renders without them. The right column
 *  is the outlet: the empty state or "Pick a session", the Devices page, or the open session. A device
 *  that cannot use terminals gets a screen saying why, in place of every page here except Devices,
 *  where it pairs (the server refuses its terminal requests too); it has no list to show, so no rail. */
export function TerminalsLayout() {
  const access = useTerminalAccess();
  const viewport = useViewportClass();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { pathname } = useLocation();
  // Any navigation (a picked row, or a session just started from the drawer) leaves the drawer closed.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);
  const sessionRoute = useMatch("/terminals/:id");
  const devicesRoute = useMatch("/terminals/devices");
  const inSession = sessionRoute !== null && devicesRoute === null;

  if (access === "loading") return null;
  if (access === "unavailable") return <RemoteOffScreen />;
  if (access === "needs-pairing") {
    return devicesRoute === null ? <UnpairedScreen /> : <Frame />;
  }

  if (viewport === "narrow") {
    return <NewSessionProvider>{inSession ? <Outlet /> : <Frame />}</NewSessionProvider>;
  }

  const wide = viewport === "wide";
  return (
    <NewSessionProvider>
      <div className={styles.shell}>
        {wide ? (
          <SessionsRail />
        ) : (
          <>
            <SessionStripRail onOpenMenu={() => setDrawerOpen(true)} />
            <SessionsDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
          </>
        )}
        <div className={devicesRoute === null ? styles.column : `${styles.column} ${styles.page}`}>
          <Outlet />
        </div>
      </div>
    </NewSessionProvider>
  );
}

/** The heading and the two tabs above the page. Its `layout` class only styles it on a phone; a tablet
 *  or desktop reaches it only when unpaired, on Devices, where there is no rail to put beside it. */
function Frame() {
  return (
    <section className={styles.layout}>
      <h1>Terminals</h1>
      <nav className={styles.tabs} aria-label="Terminal sections">
        <NavLink to="/terminals" end className={styles.tab}>
          Sessions
        </NavLink>
        <NavLink to="/terminals/devices" className={styles.tab}>
          Devices
        </NavLink>
      </nav>
      <Outlet />
    </section>
  );
}
