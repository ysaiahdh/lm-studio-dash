import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

export type ThemeMode = "system" | "light" | "dark";

export type AppPrefs = {
  serveOnLan: boolean;
  themeMode: ThemeMode;
};

const DEFAULT_PREFS: AppPrefs = {
  serveOnLan: true,
  themeMode: "system",
};

function resolveDbPath(): string {
  return path.isAbsolute(env.DB_PATH)
    ? path.resolve(env.DB_PATH)
    : path.resolve(process.cwd(), env.DB_PATH);
}

export function prefsFilePath(): string {
  return path.join(path.dirname(resolveDbPath()), "server-prefs.json");
}

function parseTheme(v: unknown): ThemeMode {
  if (v === "light" || v === "dark" || v === "system") return v;
  return "system";
}

export function loadServerPrefs(): AppPrefs {
  const file = prefsFilePath();
  try {
    const raw = fs.readFileSync(file, "utf8");
    const j = JSON.parse(raw) as Record<string, unknown>;
    return {
      serveOnLan:
        typeof j.serveOnLan === "boolean" ? j.serveOnLan : DEFAULT_PREFS.serveOnLan,
      themeMode: parseTheme(j.themeMode),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveServerPrefs(prefs: AppPrefs): void {
  const file = prefsFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(prefs, null, 2), "utf8");
}

export function patchServerPrefs(partial: Partial<AppPrefs>): AppPrefs {
  const cur = loadServerPrefs();
  const next: AppPrefs = {
    serveOnLan:
      typeof partial.serveOnLan === "boolean" ? partial.serveOnLan : cur.serveOnLan,
    themeMode: partial.themeMode ?? cur.themeMode,
  };
  saveServerPrefs(next);
  return next;
}

export function computeListenHost(serveOnLan: boolean): string {
  if (!serveOnLan) return "127.0.0.1";
  const h = env.HOST.trim();
  return h.length > 0 ? h : "0.0.0.0";
}

export function getListenHost(): string {
  return computeListenHost(loadServerPrefs().serveOnLan);
}

let runtimeListenHost: string | null = null;

export function setRuntimeListenHost(host: string): void {
  runtimeListenHost = host;
}

export function getRuntimeListenHost(): string | null {
  return runtimeListenHost;
}

export function networkRestartPending(): boolean {
  const active = runtimeListenHost;
  if (!active) return false;
  const desired = getListenHost();
  return active !== desired;
}
