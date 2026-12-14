import { NavLink, Outlet, useMatch } from "react-router-dom";
import { RemoteOffScreen, UnpairedScreen } from "../components/terminals/AccessScreen";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import styles from "./Terminals.module.css";

/** The heading and the two tabs (Sessions, Devices) shared by the terminal list pages; an open session
 *  renders without them. A device that cannot use terminals gets a screen saying why, in place of every
 *  page here except Devices, where it pairs (the server refuses its terminal requests too). */
export function TerminalsLayout() {
  const access = useTerminalAccess();
  const sessionRoute = useMatch("/terminals/:id");
  const devicesRoute = useMatch("/terminals/devices");
  const inSession = sessionRoute !== null && devicesRoute === null;

  if (access === "loading") return null;
  if (access === "unavailable") return <RemoteOffScreen />;
  if (access === "needs-pairing" && devicesRoute === null) return <UnpairedScreen />;
  if (inSession) return <Outlet />;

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
