import { NavLink } from "react-router-dom";
import { useMeta } from "../api/queries";
import type { ViewportClass } from "../hooks/useViewportClass";
import {
  FilesIcon,
  LiveIcon,
  OverviewIcon,
  ProjectsIcon,
  SessionsIcon,
  SettingsIcon,
  TerminalIcon,
} from "./icons";

const PAGES = [
  { to: "/", label: "Sessions", labelMobile: "Live", icon: <LiveIcon />, end: true },
  { to: "/overview", label: "Overview", icon: <OverviewIcon />, end: false },
  { to: "/projects", label: "Manage Projects", labelMobile: "Projects", icon: <ProjectsIcon />, end: false, desktopOnly: true },
  { to: "/sessions", label: "Manage Sessions", labelMobile: "Sessions", icon: <SessionsIcon />, end: false, desktopOnly: true },
  { to: "/files", label: "Files", icon: <FilesIcon />, end: false, remoteOnly: true },
  { to: "/terminals", label: "Terminals", icon: <TerminalIcon />, end: false, remoteOrLocal: true },
  { to: "/settings", label: "Settings", icon: <SettingsIcon />, end: false, localOnly: true },
];

/** The app name. A dev copy gets a small "dev" pill beside it; the stable copy shows its
 *  version in the tooltip. */
export function Brand() {
  const instance = useMeta().data?.instance;
  const isDev = instance?.role === "dev";
  const version = instance?.role === "stable" ? instance.version : null;
  return (
    <>
      <span className="brand" title={version ? `Version ${version}` : undefined}>
        The Ledger
      </span>
      {isDev && <span className="dev-pill">dev</span>}
    </>
  );
}

/** The same links either way: inline in the top bar (medium, wide) or a tab
 *  bar fixed to the bottom of the screen where a thumb can reach it (narrow). */
export function Nav({ viewport }: { viewport: ViewportClass }) {
  const bottom = viewport === "narrow";
  const shortLabels = viewport !== "wide";
  const meta = useMeta();
  const remoteOn = meta.data?.remote_mode.enabled === true;
  const isLocal = meta.data?.is_local === true;
  const pages = PAGES.filter(
    (page) =>
      (!page.remoteOnly || remoteOn) &&
      (!page.localOnly || isLocal) &&
      (!page.desktopOnly || !bottom) &&
      // Terminals: the PC always, another device only while Remote mode is on.
      (!page.remoteOrLocal || isLocal || remoteOn),
  );
  return (
    <nav className={bottom ? "nav nav--bottom" : "nav nav--top"} aria-label="Pages">
      {pages.map(({ to, label, labelMobile, icon, end }) => (
        <NavLink key={to} to={to} end={end} className="nav-link">
          {bottom && icon}
          <span>{shortLabels && labelMobile ? labelMobile : label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
