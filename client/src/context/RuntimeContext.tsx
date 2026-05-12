import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { apiFetch } from "../lib/api";
import { formatSampleAgeMs } from "../lib/format";

export type RuntimeHealth = {
  ok: boolean;
  time: number;
  lmBaseUrl: string;
  listenHost?: string;
  listenPort?: number;
  lastSampleTs?: number | null;
  lmApiOk?: boolean | null;
  lastLmPollTs?: number | null;
  lmPollIntervalMs?: number;
  lmApiOkLastPoll?: boolean | null;
};

export type RuntimeConfig = {
  proxyEnabled: boolean;
  proxyPort: number | null;
  sampleIntervalMs: number;
  lmPollIntervalMs?: number;
  metricsJsonMaxChars?: number;
  lmsPsCacheMs?: number;
  lmDashPowermetrics?: string;
  lmDashPowermetricsIntervalMs?: number;
  lmDashPowermetricsFan?: string;
  lmDashMacmon?: string;
  lmDashMacmonIntervalMs?: number;
  lmDashMacmonUrl?: string | null;
  lmDashMacmonSampleMs?: number;
  lmDashMacmonPipeSamples?: number;
  retentionDays?: number;
  telemetryEnvDefaults?: Record<string, unknown>;
  telemetryPrefKeys?: string[];
  mutationsRequireApiKey: boolean;
  /** When API_KEY is set: server may inject it for loopback + private LAN (see LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY). */
  trustPrivateNetworkForApiKey?: boolean;
  requireApiKeyForReads: boolean;
  listenPort?: number;
};

type RuntimeContextValue = {
  health: RuntimeHealth | null;
  config: RuntimeConfig | null;
  refresh: () => Promise<void>;
};

const RuntimeContext = createContext<RuntimeContextValue | null>(null);

const POLL_MS = 12_000;

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<RuntimeHealth | null>(null);
  const [config, setConfig] = useState<RuntimeConfig | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [h, c] = await Promise.all([
        apiFetch<RuntimeHealth>("/api/health", { signal }),
        apiFetch<RuntimeConfig>("/api/config", { signal }),
      ]);
      setHealth(h);
      setConfig(c);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    const poll = () => {
      if (document.hidden) return;
      void refresh(ac.signal);
    };
    void poll();
    const id = setInterval(poll, POLL_MS);
    const onVis = () => {
      if (!document.hidden) void refresh(ac.signal);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      ac.abort();
    };
  }, [refresh]);

  const value = useMemo<RuntimeContextValue>(
    () => ({
      health,
      config,
      refresh: () => {
        const ac = new AbortController();
        return refresh(ac.signal);
      },
    }),
    [health, config, refresh],
  );

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): RuntimeContextValue {
  const ctx = useContext(RuntimeContext);
  if (!ctx) throw new Error("useRuntime must be used within RuntimeProvider");
  return ctx;
}

export type RuntimeStatus = {
  sampleAgeLabel: string;
  bindHost: string;
  bindPort: string;
  bindLabel: string;
  lmUrl: string;
  lmApiOk: boolean | null;
  proxySummary: string;
  samplerLabel: string;
  apiLockLabel: string;
  apiLock: boolean;
};

export function useRuntimeStatus(): RuntimeStatus {
  const { health, config } = useRuntime();
  return useMemo(() => {
    const host = health?.listenHost ?? "—";
    const bindPortNum = health?.listenPort ?? config?.listenPort;
    const portFromWindow = typeof window !== "undefined" ? window.location.port : "";
    const portStr = bindPortNum != null ? String(bindPortNum) : portFromWindow || "—";
    const apiLock = Boolean(config?.mutationsRequireApiKey || config?.requireApiKeyForReads);
    return {
      sampleAgeLabel: formatSampleAgeMs(health?.lastSampleTs),
      bindHost: host,
      bindPort: portStr,
      bindLabel: `${host}:${portStr}`,
      lmUrl: health?.lmBaseUrl ?? "—",
      lmApiOk: health?.lmApiOk ?? null,
      proxySummary: config?.proxyEnabled ? `on :${config.proxyPort ?? "—"}` : "off",
      samplerLabel: config ? `${config.sampleIntervalMs / 1000}s` : "—",
      apiLockLabel: apiLock ? "API key enforced" : "Open reads",
      apiLock,
    };
  }, [health, config]);
}
