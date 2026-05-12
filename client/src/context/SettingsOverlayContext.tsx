import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

type SettingsOverlayContextValue = {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
};

const SettingsOverlayContext = createContext<SettingsOverlayContextValue | null>(null);

export function SettingsOverlayProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const toggle = useCallback(() => setIsOpen((v) => !v), []);
  const value = useMemo(
    () => ({ isOpen, open, close, toggle }),
    [isOpen, open, close, toggle],
  );
  return (
    <SettingsOverlayContext.Provider value={value}>{children}</SettingsOverlayContext.Provider>
  );
}

export function useSettingsOverlay(): SettingsOverlayContextValue {
  const ctx = useContext(SettingsOverlayContext);
  if (!ctx) {
    throw new Error("useSettingsOverlay must be used within SettingsOverlayProvider");
  }
  return ctx;
}
