import { NavLink, Outlet } from "react-router-dom";
import type { ReactNode } from "react";
import { useTheme } from "../context/ThemeContext";
import type { ThemePreference } from "../theme";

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

export default function Layout() {
  const { preference, setPreference } = useTheme();

  const set = (p: ThemePreference) => () => setPreference(p);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <div>
            <div className="brand-title">LM Studio</div>
            <div className="brand-sub">Control</div>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/" end className="nav-link">
            Overview
          </NavLink>
          <NavLink to="/models" className="nav-link">
            Models
          </NavLink>
          <NavLink to="/downloads" className="nav-link">
            Downloads
          </NavLink>
          <NavLink to="/metrics" className="nav-link">
            Metrics
          </NavLink>
          <NavLink to="/settings" className="nav-link">
            Settings
          </NavLink>
        </nav>
        <div className="sidebar-footer">
          <div className="muted tiny">Appearance</div>
          <div className="segmented" role="group" aria-label="Color theme">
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
        </div>
      </aside>
      <div className="main-wrap">
        <main className="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
