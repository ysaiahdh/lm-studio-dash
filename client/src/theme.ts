export type ThemePreference = "system" | "light" | "dark";

const LS_KEY = "lm-dash-theme-pref";

export function readStoredPreference(): ThemePreference | null {
  try {
    const v = localStorage.getItem(LS_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* private mode */
  }
  return null;
}

export function writeStoredPreference(p: ThemePreference): void {
  try {
    localStorage.setItem(LS_KEY, p);
  } catch {
    /* ignore */
  }
}

export function systemPrefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveEffective(preference: ThemePreference): "light" | "dark" {
  if (preference === "light") return "light";
  if (preference === "dark") return "dark";
  return systemPrefersDark() ? "dark" : "light";
}

/** Apply resolved theme to <html> for CSS variables + native form controls */
export function applyDomTheme(preference: ThemePreference): void {
  const effective = resolveEffective(preference);
  const root = document.documentElement;
  root.dataset.themePref = preference;
  root.dataset.theme = effective;
  root.style.colorScheme = effective === "dark" ? "dark" : "light";
  root.classList.toggle("dark", effective === "dark");
}

export function subscribeSystemTheme(cb: () => void): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const fn = () => cb();
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
}
