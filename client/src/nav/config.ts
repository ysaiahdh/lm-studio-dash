/** Keys must match `NavIcon` map in `./icons`. */
export type NavIconKey =
  | "overview"
  | "models"
  | "chat"
  | "activity"
  | "hardware"
  | "logs"
  | "settings"
  | "info";

export type PrimaryNavItem = {
  path: string;
  label: string;
  pageTitle: string;
  icon: NavIconKey;
  /** Pass through to NavLink `end` (e.g. home `/`). */
  end?: boolean;
};

/** Top bar primary destinations (order = display order). */
export const PRIMARY_NAV: readonly PrimaryNavItem[] = [
  { path: "/", label: "Overview", pageTitle: "Overview", icon: "overview", end: true },
  { path: "/models", label: "Models", pageTitle: "Models", icon: "models" },
  { path: "/chat", label: "Chat", pageTitle: "Chat", icon: "chat" },
  { path: "/activity", label: "Activity", pageTitle: "Activity", icon: "activity" },
  { path: "/hardware", label: "Hardware", pageTitle: "Hardware", icon: "hardware" },
  { path: "/logs", label: "Logs", pageTitle: "Logs", icon: "logs" },
] as const;

/** Header + mobile dock only; `/` omitted — home is brand link in shell. */
export const PRIMARY_NAV_TABS: readonly PrimaryNavItem[] = PRIMARY_NAV.filter((item) => item.path !== "/");

const EXTRA_PAGE_TITLES: Record<string, string> = {
  "/info": "Info",
  "/settings": "Settings",
  "/metrics": "Hardware",
};

export function getPageTitle(pathname: string): string {
  for (const item of PRIMARY_NAV) {
    if (item.end) {
      if (pathname === item.path) return item.pageTitle;
    } else if (pathname === item.path || pathname.startsWith(`${item.path}/`)) {
      return item.pageTitle;
    }
  }
  return EXTRA_PAGE_TITLES[pathname] ?? "Dashboard";
}

/** Route paths declared in App.tsx (lazy routes under Layout). */
export const APP_ROUTE_PATHS = [
  "/",
  "/models",
  "/chat",
  "/activity",
  "/hardware",
  "/logs",
  "/info",
  "/settings",
  "/metrics",
] as const;
