import { lazy, Suspense, useCallback, useEffect, useId, useState } from "react";
import {
  NavLink,
  Outlet,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { Settings } from "lucide-react";
import { getPageTitle, PRIMARY_NAV_TABS } from "../nav/config";
import { NavIcon } from "../nav/icons";
import { useSettingsOverlay } from "../context/SettingsOverlayContext";
import StatusBar from "./StatusBar";
import { LmsStatusPanel } from "./LmsStatusPanel";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { apiFetch } from "../lib/api";
import { formatBytesShort } from "../lib/format";
import { useVisibilityIntervalPoll } from "../lib/useVisibilityIntervalPoll";

function MobileNavLogStorage() {
  const [label, setLabel] = useState("—");
  const [title, setTitle] = useState("Dashboard log storage");
  const tick = useCallback(async (signal: AbortSignal) => {
    try {
      const r = await apiFetch<{
        totalBytes: number;
        bufferBytes: number;
        fileBytes: number | null;
        logFileConfigured: boolean;
      }>("/api/dashboard/log-storage", { signal });
      if (signal.aborted) return;
      setLabel(formatBytesShort(r.totalBytes));
      const parts = [
        `Total ${formatBytesShort(r.totalBytes)}`,
        `Memory tail ${formatBytesShort(r.bufferBytes)}`,
        r.logFileConfigured
          ? r.fileBytes != null
            ? `Log file ${formatBytesShort(r.fileBytes)}`
            : "Log file not created yet"
          : "No LOG_FILE (memory tail only)",
      ];
      setTitle(parts.join(" · "));
    } catch {
      if (signal.aborted) return;
      setLabel("—");
    }
  }, []);
  useVisibilityIntervalPoll(true, tick, 45_000);
  return (
    <div
      className="flex max-w-[4.75rem] shrink-0 flex-col justify-center border-l border-border/50 px-2 text-left"
      title={title}
    >
      <span className="text-[0.5rem] font-semibold uppercase tracking-wide text-muted-foreground">
        Logs
      </span>
      <span className="truncate font-mono text-[0.62rem] font-medium tabular-nums text-foreground/90">
        {label}
      </span>
    </div>
  );
}

const SettingsPanelLazy = lazy(() =>
  import("../pages/Settings").then((m) => ({ default: m.SettingsPanel })),
);

export default function Layout() {
  const { isOpen, open, close, toggle } = useSettingsOverlay();
  const [searchParams, setSearchParams] = useSearchParams();
  const onSettingsSheetOpenChange = useCallback(
    (next: boolean) => {
      if (next) open();
      else close();
    },
    [open, close],
  );
  const location = useLocation();

  useEffect(() => {
    if (searchParams.get("settings") !== "1") return;
    open();
    const next = new URLSearchParams(searchParams);
    next.delete("settings");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, open]);
  const title = getPageTitle(location.pathname);
  const brandGradId = `bm-${useId().replace(/:/g, "")}`;
  const isChatRoute =
    location.pathname === "/chat" || location.pathname.endsWith("/chat");

  return (
    <div
      className={cn(
        "flex flex-col",
        isChatRoute
          ? "h-[100dvh] min-h-0 overflow-hidden"
          : "min-h-screen",
      )}
    >
      <header className="sticky top-0 z-50 border-b bg-background/85 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto max-w-[1400px]">
          <div className="mx-auto flex h-14 items-center gap-2 px-3 sm:px-4">
            <div className="flex shrink-0 items-center gap-1">
              <NavLink
                to="/"
                end
                className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-muted"
                aria-label="LM Studio Dash home"
              >
                <span className="flex h-8 w-8 shrink-0" aria-hidden>
                  <svg
                    viewBox="0 0 32 32"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-8 w-8 rounded-lg"
                  >
                    <rect
                      width="32"
                      height="32"
                      rx="9"
                      fill={`url(#${brandGradId})`}
                    />
                    <path
                      d="M9 22V10l7-4 7 4v12l-7 4-7-4Z"
                      stroke="rgba(255,255,255,0.92)"
                      strokeWidth="1.35"
                      strokeLinejoin="round"
                      fill="rgba(15,23,42,0.12)"
                    />
                    <path
                      d="M16 8v16M9 12l7-4 7 4"
                      stroke="rgba(45,212,191,0.95)"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                    <defs>
                      <linearGradient
                        id={brandGradId}
                        x1="6"
                        y1="4"
                        x2="28"
                        y2="30"
                        gradientUnits="userSpaceOnUse"
                      >
                        <stop stopColor="#0f766e" />
                        <stop offset="1" stopColor="#14b8a6" />
                      </linearGradient>
                    </defs>
                  </svg>
                </span>
                <span className="hidden flex-col leading-tight sm:flex">
                  <span className="text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    LM Studio
                  </span>
                  <span className="font-display text-sm font-bold tracking-tight">
                    Dash
                  </span>
                </span>
              </NavLink>
            </div>

            <nav
              className="topnav-links-desktop hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto lg:flex"
              aria-label="Primary"
            >
              {PRIMARY_NAV_TABS.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors",
                      isActive
                        ? "bg-accent text-accent-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )
                  }
                  aria-label={item.label}
                >
                  <NavIcon name={item.icon} />
                  <span className="hidden lg:inline">{item.label}</span>
                </NavLink>
              ))}
            </nav>

            <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
              <LmsStatusPanel
                summaryLabel="LMS"
                inheritSummarySize
                className="group relative shrink-0 rounded-md px-1.5 py-1 text-xs font-semibold text-primary hover:bg-muted/80 hover:text-primary [&_summary]:px-0.5 [&_summary]:leading-none"
                panelClassName="absolute right-0 top-full z-[90] mt-1.5 max-h-[min(40vh,280px)] w-[min(420px,min(92vw,calc(100vw-2rem)))] overflow-auto rounded-lg border border-border bg-popover p-2 text-[0.72rem] text-popover-foreground shadow-lg"
              />
              <Button
                variant={
                  location.pathname === "/info" ||
                  location.pathname.startsWith("/info/")
                    ? "secondary"
                    : "outline"
                }
                size="icon"
                className="h-9 w-9 shrink-0"
                asChild
              >
                <NavLink
                  to="/info"
                  aria-label="About and documentation"
                  title="Info"
                >
                  <NavIcon name="info" />
                </NavLink>
              </Button>
              <Button
                type="button"
                variant={isOpen ? "secondary" : "outline"}
                size="icon"
                className="h-9 w-9 shrink-0"
                aria-label="Settings"
                title="Settings"
                aria-expanded={isOpen}
                aria-controls="settings-sheet-panel"
                onClick={() => toggle()}
              >
                <Settings className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      <nav
        className="fixed bottom-0 left-0 right-0 z-[58] flex h-[52px] items-stretch border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        aria-label="Primary pages"
      >
        <div className="flex min-w-0 flex-1 items-stretch justify-around gap-0.5">
          {PRIMARY_NAV_TABS.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-t-lg px-1 py-1 text-[0.58rem] font-semibold transition-colors",
                  isActive
                    ? "bg-accent/30 text-primary"
                    : "text-muted-foreground hover:bg-muted",
                )
              }
              aria-label={item.label}
            >
              <NavIcon name={item.icon} />
              <span className="max-w-full truncate">{item.label}</span>
            </NavLink>
          ))}
        </div>
        <MobileNavLogStorage />
      </nav>

      <div className="flex min-h-0 flex-1 flex-col pb-[calc(2.375rem+52px)] lg:pb-[2.375rem]">
        <h1 id="shell-page-title" className="sr-only">
          {title}
        </h1>
        <main
          className={cn(
            "main main-scroll flex-1",
            isChatRoute && "main-chat-fill",
          )}
          id="main-content"
          aria-labelledby="shell-page-title"
        >
          <Outlet />
        </main>
      </div>

      <StatusBar />

      <Sheet open={isOpen} onOpenChange={onSettingsSheetOpenChange}>
        <SheetContent
          side="right"
          id="settings-sheet-panel"
          className="flex w-full flex-col overflow-y-auto p-0 sm:max-w-2xl"
        >
          <SheetTitle className="sr-only">Settings</SheetTitle>
          <SheetDescription className="sr-only">
            Appearance, API access, server and network options, telemetry, and tools.
          </SheetDescription>
          <Suspense
            fallback={
              <div className="p-8 text-sm text-muted-foreground">
                Loading settings…
              </div>
            }
          >
            <SettingsPanelLazy />
          </Suspense>
        </SheetContent>
      </Sheet>
    </div>
  );
}
