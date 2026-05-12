import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { readUiPrefs, writeUiPrefs, type UiPrefsState } from "../lib/uiPrefs";

type Ctx = {
  prefs: UiPrefsState;
  setPrefs: (partial: Partial<UiPrefsState>) => UiPrefsState;
};

const UiPrefsContext = createContext<Ctx | null>(null);

export function UiPrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefsState] = useState<UiPrefsState>(() => readUiPrefs());

  const setPrefs = useCallback((partial: Partial<UiPrefsState>) => {
    const merged = writeUiPrefs(partial);
    setPrefsState(merged);
    return merged;
  }, []);

  const value = useMemo(() => ({ prefs, setPrefs }), [prefs, setPrefs]);

  return <UiPrefsContext.Provider value={value}>{children}</UiPrefsContext.Provider>;
}

export function useUiPrefs(): Ctx {
  const v = useContext(UiPrefsContext);
  if (!v) throw new Error("useUiPrefs outside UiPrefsProvider");
  return v;
}

export function useUiPrefsOptional(): Ctx | null {
  return useContext(UiPrefsContext);
}
