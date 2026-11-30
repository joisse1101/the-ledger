import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { DesktopOnly } from "./components/DesktopOnly";
import { DevicesPage } from "./pages/DevicesPage";
import { FilesPage } from "./pages/FilesPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { SessionsPage } from "./pages/SessionsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TerminalViewPage } from "./pages/TerminalViewPage";
import { TerminalsLayout } from "./pages/TerminalsLayout";
import { TerminalsPage } from "./pages/TerminalsPage";
import { LiveSessionsPage } from "./pages/LiveSessionsPage";

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<LiveSessionsPage />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route
          path="projects"
          element={
            <DesktopOnly title="Projects">
              <ProjectsPage />
            </DesktopOnly>
          }
        />
        <Route
          path="sessions"
          element={
            <DesktopOnly title="Sessions">
              <SessionsPage />
            </DesktopOnly>
          }
        />
        <Route path="files" element={<FilesPage />} />
        <Route path="terminals" element={<TerminalsLayout />}>
          <Route index element={<TerminalsPage />} />
          <Route path="devices" element={<DevicesPage />} />
        </Route>
        <Route path="terminals/:id" element={<TerminalViewPage />} />
        <Route path="settings" element={<SettingsPage />} />
        {/* `vite preview` serves this app for any unknown path, so send those home. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
