import { NavLink, Navigate, Outlet } from "react-router-dom";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import styles from "./Terminals.module.css";

/** The heading and the two tabs (Sessions, Devices) shared by the terminal list pages. Another device
 *  while Remote mode is off has no terminals (the server refuses them too), so it is sent home. */
export function TerminalsLayout() {
  const access = useTerminalAccess();
  if (access === "unavailable") return <Navigate to="/" replace />;
  if (access === "loading") return null;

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
