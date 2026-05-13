import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiFetch } from "../lib/api";
import { formatSampleAgeMs } from "../lib/format";
import { useVisibilityIntervalPoll } from "../lib/useVisibilityIntervalPoll";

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

  useVisibilityIntervalPoll(true, refresh, POLL_MS);

  const value = useMemo<RuntimeContextValue>(
    () => ({ health, config, refresh }),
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
    const readsLocked = Boolean(config?.requireApiKeyForReads);
    const writesLocked = Boolean(config?.mutationsRequireApiKey);
    let apiLockLabel = "API: open";
    if (apiLock) {
      if (readsLocked && writesLocked) apiLockLabel = "API: key for reads & writes";
      else if (readsLocked) apiLockLabel = "API: key for reads";
      else if (writesLocked) apiLockLabel = "API: key for writes";
      else apiLockLabel = "API: key required";
    }
    return {
      sampleAgeLabel: formatSampleAgeMs(health?.lastSampleTs),
      bindHost: host,
      bindPort: portStr,
      bindLabel: `${host}:${portStr}`,
      lmUrl: health?.lmBaseUrl ?? "—",
      lmApiOk: health?.lmApiOk ?? null,
      proxySummary: config?.proxyEnabled ? `on :${config.proxyPort ?? "—"}` : "off",
      samplerLabel: config ? `${config.sampleIntervalMs / 1000}s` : "—",
      apiLockLabel,
      apiLock,
    };
  }, [health, config]);
}
