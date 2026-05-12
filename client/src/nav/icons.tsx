import type { ReactNode } from "react";
import type { NavIconKey } from "./config";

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

function IconChat() {
  return (
    <svg className="nav-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21 12a8 8 0 0 1-8 8H9l-5 3v-3H5a8 8 0 0 1 0-16h8a8 8 0 0 1 8 8Z"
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
      <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M4 7h16M4 12h10M4 17h6" />
      <path fill="currentColor" d="M17 10h3v7h-3z" opacity="0.35" />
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
      <path fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" d="M4 21v-7m8 7V4m8 17v-4" />
      <circle cx="4" cy="12" r="2.25" fill="var(--panel-solid)" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="12" cy="7" r="2.25" fill="var(--panel-solid)" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="20" cy="15" r="2.25" fill="var(--panel-solid)" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}

function IconInfo() {
  return (
    <svg className="nav-ico nav-ico-sm" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.4" />
      <path fill="currentColor" d="M12 7.25a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Zm-1 4.5h2v6.25h-2v-6.25Z" />
    </svg>
  );
}

const byKey: Record<NavIconKey, () => ReactNode> = {
  overview: IconOverview,
  models: IconModels,
  chat: IconChat,
  activity: IconActivity,
  hardware: IconHardware,
  logs: IconLogs,
  settings: IconSettings,
  info: IconInfo,
};

export function NavIcon({ name }: { name: NavIconKey }) {
  const Cmp = byKey[name];
  return <Cmp />;
}
