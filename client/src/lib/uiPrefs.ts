export type UiDensity = "cozy" | "compact";

/** Header subnav + rich status metrics. Hidden saves API polling. */
export type ShellStripMode = "full" | "compact" | "hidden";

/** Root font scale (readability). */
export type UiScale = "standard" | "comfortable" | "large";

export type ActivityFilterPreset = {
  id: string;
  name: string;
  hours: number;
  viaProxy: "any" | "true" | "false";
  modelsCsv: string;
  pathPrefix: string;
};

const STORAGE_KEY = "lm-dash-ui-v1";

const HOUR_OPTIONS = [1, 6, 12, 24, 72, 168] as const;

export type UiPrefsState = {
  density: UiDensity;
  activityDefaultHours: number;
  filterPresets: ActivityFilterPreset[];
  shellStripMode: ShellStripMode;
  uiScale: UiScale;
  reduceMotion: boolean;
};

function parsePresets(raw: unknown): ActivityFilterPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: ActivityFilterPreset[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    const name = typeof o.name === "string" ? o.name : "";
    const hours = typeof o.hours === "number" ? o.hours : 24;
    const vp = o.viaProxy;
    const viaProxy = vp === "true" || vp === "false" ? vp : "any";
    const modelsCsv = typeof o.modelsCsv === "string" ? o.modelsCsv : "";
    const pathPrefix = typeof o.pathPrefix === "string" ? o.pathPrefix : "";
    if (!id || !name) continue;
    if (!HOUR_OPTIONS.includes(hours as (typeof HOUR_OPTIONS)[number])) continue;
    out.push({ id, name, hours, viaProxy, modelsCsv, pathPrefix });
    if (out.length >= 12) break;
  }
  return out;
}

export function readUiPrefs(): UiPrefsState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        density: "cozy",
        activityDefaultHours: 24,
        filterPresets: [],
        shellStripMode: "full",
        uiScale: "standard",
        reduceMotion: false,
      };
    }
    const j = JSON.parse(raw) as Record<string, unknown>;
    const density: UiDensity = j.density === "compact" ? "compact" : "cozy";
    const ah = typeof j.activityDefaultHours === "number" ? j.activityDefaultHours : 24;
    const activityDefaultHours: number =
      typeof ah === "number" && HOUR_OPTIONS.includes(ah as (typeof HOUR_OPTIONS)[number]) ? ah : 24;
    const ss = j.shellStripMode;
    const shellStripMode: ShellStripMode =
      ss === "compact" || ss === "hidden" ? ss : "full";
    const sc = j.uiScale;
    const uiScale: UiScale =
      sc === "comfortable" || sc === "large" ? sc : "standard";
    const reduceMotion = j.reduceMotion === true;
    return {
      density,
      activityDefaultHours,
      filterPresets: parsePresets(j.filterPresets),
      shellStripMode,
      uiScale,
      reduceMotion,
    };
  } catch {
    return {
      density: "cozy",
      activityDefaultHours: 24,
      filterPresets: [],
      shellStripMode: "full",
      uiScale: "standard",
      reduceMotion: false,
    };
  }
}

export function writeUiPrefs(next: Partial<UiPrefsState>): UiPrefsState {
  const cur = readUiPrefs();
  const nextHours =
    typeof next.activityDefaultHours === "number" &&
    HOUR_OPTIONS.includes(next.activityDefaultHours as (typeof HOUR_OPTIONS)[number])
      ? next.activityDefaultHours
      : cur.activityDefaultHours;
  const merged: UiPrefsState = {
    density: next.density ?? cur.density,
    activityDefaultHours: nextHours,
    filterPresets: next.filterPresets ?? cur.filterPresets,
    shellStripMode: next.shellStripMode ?? cur.shellStripMode,
    uiScale: next.uiScale ?? cur.uiScale,
    reduceMotion: next.reduceMotion ?? cur.reduceMotion,
  };
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      density: merged.density,
      activityDefaultHours: merged.activityDefaultHours,
      filterPresets: merged.filterPresets,
      shellStripMode: merged.shellStripMode,
      uiScale: merged.uiScale,
      reduceMotion: merged.reduceMotion,
    })
  );
  applyAllUiPrefsToDocument(merged);
  return merged;
}

export function applyUiDensityToDocument(density: UiDensity): void {
  document.documentElement.dataset.density = density;
}

export function applyShellStripToDocument(mode: ShellStripMode): void {
  document.documentElement.dataset.shellStrip = mode;
}

export function applyUiScaleToDocument(scale: UiScale): void {
  document.documentElement.dataset.uiScale = scale;
}

export function applyReduceMotionToDocument(on: boolean): void {
  if (on) document.documentElement.dataset.reduceMotion = "1";
  else document.documentElement.removeAttribute("data-reduce-motion");
}

export function applyAllUiPrefsToDocument(p: UiPrefsState): void {
  applyUiDensityToDocument(p.density);
  applyShellStripToDocument(p.shellStripMode);
  applyUiScaleToDocument(p.uiScale);
  applyReduceMotionToDocument(p.reduceMotion);
}

export function appendFilterPreset(preset: Omit<ActivityFilterPreset, "id"> & { id?: string }): UiPrefsState {
  const cur = readUiPrefs();
  const id = preset.id ?? `p-${Date.now()}`;
  const nextList = [{ ...preset, id }, ...cur.filterPresets].slice(0, 12);
  return writeUiPrefs({ filterPresets: nextList });
}

export function removeFilterPreset(id: string): UiPrefsState {
  const cur = readUiPrefs();
  return writeUiPrefs({ filterPresets: cur.filterPresets.filter((p) => p.id !== id) });
}
