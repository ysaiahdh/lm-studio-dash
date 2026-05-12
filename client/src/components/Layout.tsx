import { NavLink, Outlet, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useId } from "react";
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
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
      />
    </svg>
  );
}

function IconInfo() {
  return (
    <svg className="nav-ico nav-ico-sm" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.4" />
      <path
        fill="currentColor"
        d="M12 7.25a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Zm-1 4.5h2v6.25h-2v-6.25Z"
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
  const brandGradId = `bm-${useId().replace(/:/g, "")}`;

  const set = (p: ThemePreference) => () => setPreference(p);

  return (
    <div className="app-shell">
      <header className="app-topnav">
        <div className="app-topnav-inner">
          <div className="brand-cluster">
            <NavLink to="/" end className="brand-compact" aria-label="LM Studio Control home">
              <span className="brand-mark-svg brand-mark-sm" aria-hidden>
                <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect width="32" height="32" rx="9" fill={`url(#${brandGradId})`} />
                  <path
                    d="M9 22V10l7-4 7 4v12l-7 4-7-4Z"
                    stroke="rgba(255,255,255,0.92)"
                    strokeWidth="1.35"
                    strokeLinejoin="round"
                    fill="rgba(15,23,42,0.12)"
                  />
                  <path d="M16 8v16M9 12l7-4 7 4" stroke="rgba(45,212,191,0.95)" strokeWidth="1.2" strokeLinecap="round" />
                  <defs>
                    <linearGradient id={brandGradId} x1="6" y1="4" x2="28" y2="30" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#0f766e" />
                      <stop offset="1" stopColor="#14b8a6" />
                    </linearGradient>
                  </defs>
                </svg>
              </span>
              <span className="brand-compact-text">
                <span className="brand-kicker">LM Studio</span>
                <span className="brand-title-sm">Control</span>
              </span>
            </NavLink>
            <NavLink
              to="/info"
              className={({ isActive }) => "brand-info-btn" + (isActive ? " brand-info-btn-active" : "")}
              aria-label="About and documentation"
              title="Info"
            >
              <IconInfo />
            </NavLink>
          </div>
          <nav className="topnav-links" aria-label="Primary">
            <NavLink to="/" end className="topnav-link" aria-label="Overview">
              <IconOverview />
              <span className="nav-link-label">Overview</span>
            </NavLink>
            <NavLink to="/models" className="topnav-link" aria-label="Models">
              <IconModels />
              <span className="nav-link-label">Models</span>
            </NavLink>
            <NavLink to="/activity" className="topnav-link" aria-label="Activity">
              <IconActivity />
              <span className="nav-link-label">Activity</span>
            </NavLink>
            <NavLink to="/hardware" className="topnav-link" aria-label="Hardware">
              <IconHardware />
              <span className="nav-link-label">Hardware</span>
            </NavLink>
            <NavLink to="/downloads" className="topnav-link" aria-label="Downloads">
              <IconDownloads />
              <span className="nav-link-label">Downloads</span>
            </NavLink>
            <NavLink to="/logs" className="topnav-link" aria-label="Logs">
              <IconLogs />
              <span className="nav-link-label">Logs</span>
            </NavLink>
          </nav>
          <div className="topnav-right">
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
        <h1 id="shell-page-title" className="sr-only">
          {title}
        </h1>
        <main className="main main-scroll" id="main-content" aria-labelledby="shell-page-title">
          <Outlet />
        </main>
      </div>
      <StatusBar />
    </div>
  );
}
