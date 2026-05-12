import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  applyDomTheme,
  readStoredPreference,
  resolveEffective,
  subscribeSystemTheme,
  writeStoredPreference,
  type ThemePreference,
} from "../theme";
import { getApiKey } from "../lib/api";

type Ctx = {
  preference: ThemePreference;
  effective: "light" | "dark";
  setPreference: (p: ThemePreference) => void;
};

const ThemeContext = createContext<Ctx | null>(null);

async function fetchServerTheme(): Promise<ThemePreference | null> {
  try {
    const r = await fetch("/api/settings/appearance");
    if (!r.ok) return null;
    const j = (await r.json()) as { themeMode?: string };
    if (j.themeMode === "light" || j.themeMode === "dark" || j.themeMode === "system") {
      return j.themeMode;
    }
  } catch {
    /* offline */
  }
  return null;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const hadLocalOnMount = useRef(!!readStoredPreference());
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    return readStoredPreference() ?? "system";
  });
  const preferenceRef = useRef(preference);
  preferenceRef.current = preference;
  const syncedOnce = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const effective = useMemo(() => resolveEffective(preference), [preference]);

  const setPreference = useCallback((p: ThemePreference) => {
    setPreferenceState(p);
    writeStoredPreference(p);
    applyDomTheme(p);
  }, []);

  useEffect(() => {
    applyDomTheme(preference);
  }, [preference]);

  useEffect(() => {
    return subscribeSystemTheme(() => {
      applyDomTheme(preferenceRef.current);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const server = await fetchServerTheme();
      if (cancelled) return;
      if (!hadLocalOnMount.current && server != null) {
        setPreferenceState(server);
        writeStoredPreference(server);
        applyDomTheme(server);
      }
      syncedOnce.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!syncedOnce.current) return;
    const key = getApiKey();
    if (!key) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void fetch("/api/settings/appearance", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": key,
        },
        body: JSON.stringify({ themeMode: preference }),
      }).catch(() => {});
    }, 450);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [preference]);

  const value = useMemo(
    () => ({ preference, effective, setPreference }),
    [preference, effective, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Ctx {
  const v = useContext(ThemeContext);
  if (!v) throw new Error("useTheme outside ThemeProvider");
  return v;
}
