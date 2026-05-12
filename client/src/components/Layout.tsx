import { NavLink, Outlet, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useTheme } from "../context/ThemeContext";
import type { ThemePreference } from "../theme";
import StatusBar from "./StatusBar";

function Seg({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={"segment" + (active ? " segment-active" : "")}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function IconOverview() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z"
      />
    </svg>
  );
}

function IconModels() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3 3 8.2v7.6L12 21l9-5.2V8.2L12 3Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        d="M12 12 3 8.2M12 12v9M12 12l9-3.8"
      />
    </svg>
  );
}

function IconActivity() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        d="M4 19V5M8 19V9M12 19v-4M16 19v-7M20 19V11"
      />
    </svg>
  );
}

function IconHardware() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        d="M4 7h16M4 12h10M4 17h6"
      />
      <path fill="currentColor" d="M17 10h3v7h-3z" opacity="0.35" />
    </svg>
  );
}

function IconDownloads() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 21h16"
      />
    </svg>
  );
}

function IconLogs() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        d="M8 5h12M8 10h12M8 15h8M4 5h1v0M4 10h1v0M4 15h1v0"
      />
    </svg>
  );
}

function IconSettings() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.75" />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
      />
    </svg>
  );
}

const routeTitle: Record<string, string> = {
  "/": "Overview",
  "/models": "Models",
  "/activity": "Activity",
  "/hardware": "Hardware",
  "/downloads": "Downloads",
  "/logs": "Logs",
  "/info": "Info",
  "/settings": "Settings",
};

export default function Layout() {
  const { preference, setPreference } = useTheme();
  const location = useLocation();
  const title = routeTitle[location.pathname] ?? "Dashboard";

  const set = (p: ThemePreference) => () => setPreference(p);

  return (
    <div className="app-shell">
      <header className="app-topnav">
        <div className="app-topnav-inner">
          <NavLink to="/" className="brand-compact" end>
            <span className="brand-mark brand-mark-sm" aria-hidden />
            <span className="brand-compact-text">
              <span className="brand-kicker">LM Studio</span>
              <span className="brand-title-sm">Control</span>
            </span>
          </NavLink>
          <nav className="topnav-links" aria-label="Primary">
            <NavLink to="/" end className="topnav-link">
              <IconOverview />
              <span>Overview</span>
            </NavLink>
            <NavLink to="/models" className="topnav-link">
              <IconModels />
              <span>Models</span>
            </NavLink>
            <NavLink to="/activity" className="topnav-link">
              <IconActivity />
              <span>Activity</span>
            </NavLink>
            <NavLink to="/hardware" className="topnav-link">
              <IconHardware />
              <span>Hardware</span>
            </NavLink>
            <NavLink to="/downloads" className="topnav-link">
              <IconDownloads />
              <span>Downloads</span>
            </NavLink>
            <NavLink to="/logs" className="topnav-link">
              <IconLogs />
              <span>Logs</span>
            </NavLink>
          </nav>
          <div className="topnav-right">
            <NavLink to="/info" className="topnav-info">
              Info
            </NavLink>
            <div className="segmented topnav-theme" role="group" aria-label="Color theme">
              <Seg active={preference === "system"} onClick={set("system")}>
                Auto
              </Seg>
              <Seg active={preference === "light"} onClick={set("light")}>
                Light
              </Seg>
              <Seg active={preference === "dark"} onClick={set("dark")}>
                Dark
              </Seg>
            </div>
            <NavLink
              to="/settings"
              className={({ isActive }) => "shell-settings" + (isActive ? " shell-settings-active" : "")}
              aria-label="Settings"
              title="Settings"
            >
              <IconSettings />
            </NavLink>
          </div>
        </div>
      </header>

      <div className="app-main-col">
        <header className="shell-header">
          <div className="shell-header-inner">
            <div className="shell-breadcrumb">
              <span className="shell-bc-root">Console</span>
              <span className="shell-bc-sep" aria-hidden>
                /
              </span>
              <h1 className="shell-bc-page" id="shell-page-title">
                {title}
              </h1>
            </div>
          </div>
        </header>
        <main className="main main-scroll" id="main-content" aria-labelledby="shell-page-title">
          <Outlet />
        </main>
      </div>
      <StatusBar />
    </div>
  );
}
