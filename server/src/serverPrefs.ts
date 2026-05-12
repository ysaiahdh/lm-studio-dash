import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

export type ThemeMode = "system" | "light" | "dark";

export type LivePreviewMode = "metadata" | "redacted" | "full";

export type DefaultLoadOptions = {
  gpu?: string;
  contextLength?: number;
  contextLengthMin?: number;
  contextLengthMax?: number;
  parallel?: number;
  ttl?: number;
  identifier?: string;
};

/** In-memory overrides persisted in `server-prefs.json` (optional). */
export type RuntimePrefs = {
  proxyEnabled?: boolean;
  proxyPort?: number;
  lmApiToken?: string;
};

export type AppPrefs = {
  serveOnLan: boolean;
  themeMode: ThemeMode;
  livePreviewMode?: LivePreviewMode;
  defaultLoadOptions?: DefaultLoadOptions;
  recentModelKeys?: string[];
  runtime?: RuntimePrefs;
};

const DEFAULT_PREFS: AppPrefs = {
  serveOnLan: true,
  themeMode: "system",
  livePreviewMode: "metadata",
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

function parseLivePreview(v: unknown): LivePreviewMode {
  if (v === "metadata" || v === "redacted" || v === "full") return v;
  return "metadata";
}

function parseRuntime(v: unknown): RuntimePrefs | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: RuntimePrefs = {};
  if (typeof o.proxyEnabled === "boolean") out.proxyEnabled = o.proxyEnabled;
  if (typeof o.proxyPort === "number" && Number.isFinite(o.proxyPort)) {
    const p = Math.floor(o.proxyPort);
    if (p >= 1 && p <= 65535) out.proxyPort = p;
  }
  if (typeof o.lmApiToken === "string") out.lmApiToken = o.lmApiToken;
  return Object.keys(out).length ? out : undefined;
}

function mergeRuntimePrefs(
  cur: RuntimePrefs | undefined,
  patch: Partial<Record<keyof RuntimePrefs, RuntimePrefs[keyof RuntimePrefs] | undefined>>
): RuntimePrefs | undefined {
  const base: RuntimePrefs = { ...(cur ?? {}) };
  (Object.entries(patch) as [keyof RuntimePrefs, unknown][]).forEach(([k, v]) => {
    if (v === undefined) {
      delete base[k];
    } else {
      (base as Record<string, unknown>)[k] = v;
    }
  });
  return Object.keys(base).length > 0 ? base : undefined;
}

export function loadServerPrefs(): AppPrefs {
  const file = prefsFilePath();
  try {
    const raw = fs.readFileSync(file, "utf8");
    const j = JSON.parse(raw) as Record<string, unknown>;
    const dlo = j.defaultLoadOptions;
    const recent = j.recentModelKeys;
    return {
      serveOnLan:
        typeof j.serveOnLan === "boolean" ? j.serveOnLan : DEFAULT_PREFS.serveOnLan,
      themeMode: parseTheme(j.themeMode),
      livePreviewMode: parseLivePreview(j.livePreviewMode),
      defaultLoadOptions:
        dlo && typeof dlo === "object" ? (dlo as DefaultLoadOptions) : undefined,
      recentModelKeys: Array.isArray(recent)
        ? (recent as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 24)
        : undefined,
      runtime: parseRuntime(j.runtime),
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
    livePreviewMode: partial.livePreviewMode ?? cur.livePreviewMode,
    defaultLoadOptions:
      partial.defaultLoadOptions !== undefined ? partial.defaultLoadOptions : cur.defaultLoadOptions,
    recentModelKeys:
      partial.recentModelKeys !== undefined ? partial.recentModelKeys : cur.recentModelKeys,
    runtime:
      partial.runtime !== undefined ? mergeRuntimePrefs(cur.runtime, partial.runtime) : cur.runtime,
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
