import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  ArrowRight,
  FlaskConical,
  Gauge,
  KeyRound,
  Palette,
  ServerCog,
} from "lucide-react";
import { apiFetch, getApiKey, setApiKey } from "../lib/api";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { useSettingsOverlay } from "../context/SettingsOverlayContext";
import { useTheme } from "../context/ThemeContext";
import { useUiPrefs } from "../context/UiPrefsContext";
import type { ThemePreference } from "../theme";
import type { ShellStripMode, UiDensity, UiScale } from "../lib/uiPrefs";
import {
  ACTIVITY_TABLE_MAX_ROWS,
  ACTIVITY_TABLE_VISIBLE_ROWS,
} from "../lib/uiPrefs";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { PageSection } from "../components/page-layout/PageSection";
import { toErrMessage } from "../lib/errors";
import {
  TelemetrySettingsPanel,
  type TelemetryEnvDefaults,
  type TelemetryPrefKey,
  type TriMode,
} from "../components/TelemetrySettingsPanel";

/** Must match server `CLEAR_APPLICATION_MEMORY_CONFIRM` (`server/src/clearApplicationMemory.ts`). */
const CLEAR_APPLICATION_MEMORY_CONFIRM = "DELETE ALL DASHBOARD DATA" as const;

type AdvancedEnvDefaults = {
  liveActivityParseStride: number;
  chatStreamSseLineCarryMaxChars: number;
};

type AdvancedPrefKey = keyof AdvancedEnvDefaults;

type Config = {
  lmBaseUrl: string;
  hasLmToken: boolean;
  lmApiTokenFromPrefs: boolean;
  sampleIntervalMs: number;
  lmPollIntervalMs: number;
  metricsJsonMaxChars: number;
  lmsPsCacheMs: number;
  lmDashPowermetrics: TriMode;
  lmDashPowermetricsIntervalMs: number;
  lmDashPowermetricsFan: TriMode;
  lmDashIsmc: TriMode;
  lmDashIsmcIntervalMs: number;
  lmDashMacmon: TriMode;
  lmDashMacmonIntervalMs: number;
  lmDashMacmonUrl: string | null;
  lmDashMacmonSampleMs: number;
  lmDashMacmonPipeSamples: number;
  retentionDays: number;
  cacheLogIngest: boolean;
  telemetryEnvDefaults: TelemetryEnvDefaults;
  telemetryPrefKeys: TelemetryPrefKey[];
  proxyEnabled: boolean;
  proxyPort: number | null;
  proxyBasicAuthEnabled: boolean;
  proxyBasicUser: string;
  proxyInboundKeyConfigured: boolean;
  proxyLocalUrl: string | null;
  envProxyEnabled: boolean;
  envProxyPort: number;
  proxyEnabledOverriddenByPrefs: boolean;
  dashboardLocalUrl: string;
  dashboardLanIpv4: string[];
  dashboardLanUrls: string[];
  proxyLanUrls: string[] | null;
  requireApiKeyForReads: boolean;
  mutationsRequireApiKey: boolean;
  trustPrivateNetworkForApiKey?: boolean;
  serveOnLan: boolean;
  listenHost: string;
  listenPort: number;
  envHost: string;
  networkRestartPending: boolean;
  themeMode: "system" | "light" | "dark";
  resolvedLmsBinary: string;
  livePreviewMode: "off" | "metadata" | "redacted" | "full";
  defaultLoadOptions: {
    gpu?: string;
    contextLength?: number;
    contextLengthMin?: number;
    contextLengthMax?: number;
    parallel?: number;
    ttl?: number;
    identifier?: string;
  } | null;
  recentModelKeys: string[];
  modelsRoot: string;
  dbPath: string;
  corsOrigin: string;
  diskCheckPath: string | null;
  powermetricsPath: string | null;
  macmonPath: string | null;
  ismcPath: string | null;
  lmsPath: string | null;
  liveActivityParseStride: number;
  chatStreamSseLineCarryMaxChars: number;
  advancedEnvDefaults: AdvancedEnvDefaults;
  advancedPrefKeys: AdvancedPrefKey[];
  logLevel: string;
  logFile: string | null;
};

const inputClass =
  "mt-1.5 flex h-10 w-full rounded-lg border border-border/80 bg-background/90 px-3 py-2 text-sm text-foreground shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/45 focus-visible:ring-2 focus-visible:ring-primary/25";

const selectClass = cn(
  inputClass,
  "cursor-pointer appearance-none bg-[length:1rem] bg-[right_0.65rem_center] bg-no-repeat pr-10",
);

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium tracking-tight text-foreground">
          {label}
        </div>
        {hint ? (
          <p className="mt-0.5 text-xs leading-relaxed text-foreground/70">
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  "aria-label": ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  "aria-label": string;
}) {
  return (
    <div
      className="inline-flex rounded-lg border border-border/70 bg-muted/30 p-0.5 shadow-inner"
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((o) => (
        <Button
          key={o.value}
          type="button"
          variant={value === o.value ? "secondary" : "ghost"}
          size="sm"
          className={cn(
            "h-8 rounded-md px-2.5 text-xs font-semibold sm:px-3",
            value === o.value && "shadow-sm",
          )}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

export function SettingsPanel() {
  const reportError = useReportError();
  const reportSettingsError = (e: unknown) =>
    reportError(toErrMessage(e), { title: "Settings" });
  const { close } = useSettingsOverlay();
  const { preference, setPreference } = useTheme();
  const { prefs, setPrefs } = useUiPrefs();
  const [keyInput, setKeyInput] = useState(getApiKey());
  const [cfg, setCfg] = useState<Config | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [chatModel, setChatModel] = useState("");
  const [chatOut, setChatOut] = useState<string | null>(null);
  const [liveMode, setLiveMode] =
    useState<Config["livePreviewMode"]>("metadata");
  const [proxyToggle, setProxyToggle] = useState(false);
  const [proxyPortDraft, setProxyPortDraft] = useState("");
  const [proxyBasicAuth, setProxyBasicAuth] = useState(false);
  const [proxyUserDraft, setProxyUserDraft] = useState("");
  const [proxyPasswordDraft, setProxyPasswordDraft] = useState("");
  const [proxyPasswordDirty, setProxyPasswordDirty] = useState(false);
  const [proxyInboundKeyDraft, setProxyInboundKeyDraft] = useState("");
  const [proxyInboundKeyDirty, setProxyInboundKeyDirty] = useState(false);
  const [dangerMemoryPhrase, setDangerMemoryPhrase] = useState("");
  const [clearingMemory, setClearingMemory] = useState(false);
  const [lmTokenDraft, setLmTokenDraft] = useState("");
  const [advStrideDraft, setAdvStrideDraft] = useState("");
  const [advChatStreamCarryDraft, setAdvChatStreamCarryDraft] = useState("");

  useEffect(() => {
    setKeyInput(getApiKey());
  }, []);

  const loadCfg = async () => {
    try {
      const c = await apiFetch<Config>("/api/config");
      setCfg(c);
      setLiveMode(c.livePreviewMode ?? "metadata");
    } catch (e) {
      reportSettingsError(e);
    }
  };

  useEffect(() => {
    void loadCfg();
  }, []);

  useEffect(() => {
    if (!cfg) return;
    setProxyToggle(cfg.proxyEnabled);
    setProxyBasicAuth(cfg.proxyBasicAuthEnabled);
    setProxyUserDraft(cfg.proxyBasicUser);
    setProxyPasswordDraft("");
    setProxyPasswordDirty(false);
    setProxyInboundKeyDraft("");
    setProxyInboundKeyDirty(false);
    setProxyPortDraft(
      cfg.proxyPort != null
        ? String(cfg.proxyPort)
        : cfg.envProxyPort != null
          ? String(cfg.envProxyPort)
          : "",
    );
    setAdvStrideDraft(String(cfg.liveActivityParseStride));
    setAdvChatStreamCarryDraft(String(cfg.chatStreamSseLineCarryMaxChars));
  }, [cfg]);

  const saveKey = () => {
    setApiKey(keyInput.trim());
    setNote("Saved API key in this browser.");
    void loadCfg();
  };

  const serverAction = async (path: string) => {
    setNote(null);
    try {
      await apiFetch(path, { method: "POST" });
      setNote(`OK: ${path}`);
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const saveNetwork = async (serveOnLan: boolean) => {
    setNote(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        restartRequired: boolean;
        message?: string;
      }>("/api/settings/network", {
        method: "POST",
        json: { serveOnLan },
      });
      await loadCfg();
      setNote(
        res.message ??
          (res.restartRequired ? "Saved. Restart required." : "Saved."),
      );
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const saveLivePreview = async () => {
    setNote(null);
    try {
      await apiFetch("/api/settings/live-preview", {
        method: "POST",
        json: { livePreviewMode: liveMode },
      });
      setNote("Saved live preview mode.");
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const saveProxySettings = async () => {
    setNote(null);
    const portNum =
      proxyPortDraft.trim() === "" ? undefined : Number(proxyPortDraft);
    if (
      portNum !== undefined &&
      (!Number.isFinite(portNum) || portNum < 1024 || portNum > 65535)
    ) {
      reportError("Proxy port must be between 1024 and 65535.", {
        title: "Settings",
      });
      return;
    }
    try {
      const body: Record<string, unknown> = {
        proxyEnabled: proxyToggle,
        ...(portNum !== undefined ? { proxyPort: portNum } : {}),
        proxyBasicAuthEnabled: proxyBasicAuth,
        proxyBasicUser: proxyUserDraft.trim(),
      };
      if (proxyPasswordDirty) {
        body.proxyBasicPassword = proxyPasswordDraft;
      }
      if (proxyInboundKeyDirty) {
        body.proxyInboundKey = proxyInboundKeyDraft.trim();
      }
      const res = await apiFetch<{
        ok: boolean;
        proxyEnabled: boolean;
        proxyPort: number | null;
        proxyLocalUrl: string | null;
      }>("/api/settings/proxy", {
        method: "POST",
        json: body,
      });
      setNote(
        res.proxyEnabled
          ? `LM proxy on (${res.proxyLocalUrl ?? `port ${res.proxyPort ?? "?"}`}).`
          : "LM proxy disabled.",
      );
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const resetProxyToEnvironment = async () => {
    setNote(null);
    try {
      const res = await apiFetch<{ ok: boolean; proxyEnabled: boolean }>(
        "/api/settings/proxy",
        {
          method: "POST",
          json: { followEnvironment: true },
        },
      );
      setNote(
        res.proxyEnabled
          ? "Proxy remains on from environment defaults."
          : "Using environment defaults for proxy (prefs override cleared).",
      );
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const clearApplicationMemoryFromServer = async () => {
    if (dangerMemoryPhrase !== CLEAR_APPLICATION_MEMORY_CONFIRM) {
      reportError("Type the confirmation phrase exactly.", { title: "Settings" });
      return;
    }
    setNote(null);
    setClearingMemory(true);
    try {
      await apiFetch("/api/settings/clear-application-memory", {
        method: "POST",
        json: { confirm: CLEAR_APPLICATION_MEMORY_CONFIRM },
      });
      setDangerMemoryPhrase("");
      setNote(
        "Cleared SQLite telemetry, events, completions, cache logs, rollups, chat snapshots, and server log / live-activity buffers. server-prefs.json and browser settings were not changed.",
      );
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    } finally {
      setClearingMemory(false);
    }
  };

  const saveLmStudioToken = async () => {
    if (!lmTokenDraft.trim()) {
      reportError("Enter a token to save, or use “Clear stored token”.", {
        title: "Settings",
      });
      return;
    }
    setNote(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        hasLmToken: boolean;
        lmApiTokenFromPrefs: boolean;
      }>("/api/settings/lm-api-token", {
        method: "POST",
        json: { lmApiToken: lmTokenDraft },
      });
      setLmTokenDraft("");
      setNote(
        res.hasLmToken && res.lmApiTokenFromPrefs
          ? "Saved LM Studio API token in server preferences."
          : "Updated LM Studio token preferences.",
      );
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const clearLmStudioTokenPrefs = async () => {
    setNote(null);
    try {
      await apiFetch("/api/settings/lm-api-token", {
        method: "POST",
        json: { followEnvironment: true },
      });
      setLmTokenDraft("");
      setNote(
        "Removed LM Studio token from server preferences (environment fallback applies if set).",
      );
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const saveAdvancedSettings = async () => {
    setNote(null);
    const stride = Number(advStrideDraft);
    const carry = Number(advChatStreamCarryDraft);
    if (!Number.isFinite(stride) || stride < 1 || stride > 32) {
      reportError("LIVE_ACTIVITY_PARSE_STRIDE must be 1–32.", { title: "Settings" });
      return;
    }
    if (!Number.isFinite(carry) || carry < 4096 || carry > 2_097_152) {
      reportError("CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS must be 4096–2097152.", {
        title: "Settings",
      });
      return;
    }
    try {
      await apiFetch("/api/settings/advanced", {
        method: "POST",
        json: {
          liveActivityParseStride: stride,
          chatStreamSseLineCarryMaxChars: carry,
        },
      });
      setNote("Saved advanced live-activity / chat-stream settings to server preferences.");
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const resetAdvancedToEnvironment = async () => {
    setNote(null);
    try {
      await apiFetch("/api/settings/advanced", {
        method: "POST",
        json: { resetToEnvironment: true },
      });
      setNote("Cleared advanced overrides (process environment defaults apply).");
      await loadCfg();
    } catch (e) {
      reportSettingsError(e);
    }
  };

  const runChatTest = async () => {
    setChatOut(null);
    try {
      const res = await apiFetch<{ status: number; body?: unknown }>(
        "/api/lm/chat-test",
        {
          method: "POST",
          json: { model: chatModel.trim(), message: "Say OK.", max_tokens: 8 },
        },
      );
      setChatOut(JSON.stringify(res, null, 2));
    } catch (e) {
      reportError(toErrMessage(e), { title: "Chat test" });
    }
  };

  return (
    <div className="relative mx-auto w-full max-w-[1320px] px-3 pb-10 pt-2 md:px-6 md:pb-12 md:pt-4">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[min(52vh,420px)] bg-[radial-gradient(ellipse_90%_60%_at_50%_-15%,hsl(var(--primary)/0.14),transparent_55%)]"
        aria-hidden
      />
      <div className="relative space-y-10">
        <header className="space-y-2">
          <p className="font-display text-[0.65rem] font-bold uppercase tracking-[0.22em] text-primary/90">
            Configuration
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground md:text-[2.35rem]">
            Settings
          </h1>
          <p className="w-full text-pretty text-sm leading-relaxed text-muted-foreground md:text-[0.95rem]">
            Browser preferences, access keys, and how this app connects to LM Studio,
            SQLite, and hardware collectors. Values stay in this browser unless noted
            as server-side.
          </p>
        </header>

        <Tabs defaultValue="appearance" className="w-full space-y-6">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl border border-border/60 bg-muted/25 p-1 sm:grid-cols-3 lg:grid-cols-5">
            <TabsTrigger
              value="appearance"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-appearance"
            >
              <Palette className="h-3.5 w-3.5 opacity-80" />
              Look &amp; feel
            </TabsTrigger>
            <TabsTrigger
              value="access"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-access"
            >
              <KeyRound className="h-3.5 w-3.5 opacity-80" />
              Access
            </TabsTrigger>
            <TabsTrigger
              value="server"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-server"
            >
              <ServerCog className="h-3.5 w-3.5 opacity-80" />
              Server
            </TabsTrigger>
            <TabsTrigger
              value="telemetry"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-telemetry"
            >
              <Gauge className="h-3.5 w-3.5 opacity-80" />
              Telemetry
            </TabsTrigger>
            <TabsTrigger
              value="tools"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-tools"
            >
              <FlaskConical className="h-3.5 w-3.5 opacity-80" />
              Tools
            </TabsTrigger>
          </TabsList>

          {note ? (
            <p className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-sm text-foreground">
              {note}
            </p>
          ) : null}

          <TabsContent
            value="appearance"
            className="mt-0 space-y-10 outline-none"
            id="settings-appearance"
          >
            <PageSection
              kicker="This browser"
              title="Look &amp; feel"
              description="Theme, size, motion, density. Theme can sync to the server when an API key is saved; the rest stays in this browser only."
              helpContent={help.settingsInterface}
              helpLabel="Look &amp; feel"
              emphasis
              className="rounded-2xl border border-border/40 bg-gradient-to-b from-muted/[0.18] to-transparent px-4 py-6 sm:px-7 sm:py-8"
            >
              <div className="grid max-w-3xl gap-8">
                <Field
                  label="Color theme"
                  hint="Auto matches the OS. With a saved API key, theme can sync to server prefs for new sessions."
                >
                  <Segmented<ThemePreference>
                    aria-label="Color theme"
                    value={preference}
                    onChange={setPreference}
                    options={[
                      { value: "system", label: "Auto" },
                      { value: "light", label: "Light" },
                      { value: "dark", label: "Dark" },
                    ]}
                  />
                </Field>
                <Separator />
                <Field
                  label="UI density"
                  hint="Padding and spacing. This browser only."
                >
                  <Segmented<UiDensity>
                    aria-label="UI density"
                    value={prefs.density}
                    onChange={(d) => setPrefs({ density: d })}
                    options={[
                      { value: "cozy", label: "Cozy" },
                      { value: "compact", label: "Compact" },
                    ]}
                  />
                </Field>
                <Separator />
                <Field
                  label="Text size"
                  hint="Scales root font size (UI only)."
                >
                  <Segmented<UiScale>
                    aria-label="Text size"
                    value={prefs.uiScale}
                    onChange={(s) => setPrefs({ uiScale: s })}
                    options={[
                      { value: "standard", label: "Standard" },
                      { value: "comfortable", label: "Comfort" },
                      { value: "large", label: "Large" },
                    ]}
                  />
                </Field>
                <Separator />
                <Field
                  label="Status bar metrics"
                  hint="Footer telemetry density. Hidden stops overview polling; compact hides some chips."
                >
                  <Segmented<ShellStripMode>
                    aria-label="Status bar metrics density"
                    value={prefs.shellStripMode}
                    onChange={(m) => setPrefs({ shellStripMode: m })}
                    options={[
                      { value: "full", label: "Full" },
                      { value: "compact", label: "Compact" },
                      { value: "hidden", label: "Hidden" },
                    ]}
                  />
                </Field>
                <Separator />
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/50 bg-muted/15 p-3 transition-colors hover:bg-muted/25">
                  <input
                    type="checkbox"
                    checked={prefs.reduceMotion}
                    onChange={(e) =>
                      setPrefs({ reduceMotion: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary/30"
                  />
                  <span>
                    <span className="text-sm font-medium text-foreground">
                      Reduce motion
                    </span>
                    <span className="mt-0.5 block text-xs text-foreground/68">
                      Less motion in the shell (respects reduced-motion style).
                    </span>
                  </span>
                </label>
                <Separator />
                <Field
                  label="Default Activity window"
                  hint="Default when you open Activity. Reload Activity after changing."
                >
                  <select
                    className={selectClass}
                    value={prefs.activityDefaultHours}
                    onChange={(e) => {
                      const h = Number(e.target.value);
                      if (![1, 6, 12, 24, 72, 168].includes(h)) return;
                      setPrefs({ activityDefaultHours: h });
                    }}
                    style={{
                      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2371717a' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                    }}
                  >
                    {[1, 6, 12, 24, 72, 168].map((h) => (
                      <option key={h} value={h}>
                        Last {h}h
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Activity table row cap"
                  hint="Max rows returned for long tables (10–500). Scroll when the list exceeds the visible row budget."
                >
                  <input
                    type="number"
                    min={ACTIVITY_TABLE_MAX_ROWS.min}
                    max={ACTIVITY_TABLE_MAX_ROWS.max}
                    step={5}
                    className={inputClass}
                    value={prefs.activityTableMaxRows}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setPrefs({ activityTableMaxRows: n });
                    }}
                  />
                </Field>
                <Field
                  label="Activity table visible rows"
                  hint="Rows visible before scroll (3–30), capped by the row cap above."
                >
                  <input
                    type="number"
                    min={ACTIVITY_TABLE_VISIBLE_ROWS.min}
                    max={ACTIVITY_TABLE_VISIBLE_ROWS.max}
                    step={1}
                    className={inputClass}
                    value={prefs.activityTableVisibleRows}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setPrefs({ activityTableVisibleRows: n });
                    }}
                  />
                </Field>
              </div>
            </PageSection>
          </TabsContent>

          <TabsContent value="access" className="mt-0 space-y-10 outline-none">
            <PageSection
              kicker="Browser"
              title="Dashboard API key"
              description={
                <>
                  Sent as{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.7rem]">
                    X-API-Key
                  </code>{" "}
                  from this browser to your dashboard host only.
                </>
              }
              helpContent={help.settingsApiKey}
              helpLabel="API key"
              emphasis
              className="rounded-2xl border border-border/40 bg-gradient-to-b from-muted/[0.14] to-transparent px-4 py-6 sm:px-7 sm:py-8"
            >
              <div className="max-w-2xl space-y-4">
                <Field
                  label="Key"
                  hint="If the server sets API_KEY, clients must send a matching key (unless loopback / trusted-LAN injection). With no server key, use a firewall."
                >
                  <input
                    type="password"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    autoComplete="off"
                    className={inputClass}
                    placeholder="Paste key…"
                  />
                </Field>
                <Button
                  type="button"
                  onClick={saveKey}
                  className="font-semibold"
                >
                  Save in this browser
                </Button>
              </div>
            </PageSection>

            <PageSection
              kicker="Server"
              title="Live preview privacy"
              description="How much streamed completion text is kept for Overview live preview. The HTTP proxy does not fill this buffer; choose Off to skip updates."
              helpContent={help.settingsLivePreview}
              helpLabel="Live preview"
              className="border-t border-border/35 pt-10"
            >
              <div className="max-w-2xl space-y-4">
                <Field label="Retention mode">
                  <select
                    className={selectClass}
                    value={liveMode}
                    onChange={(e) =>
                      setLiveMode(e.target.value as Config["livePreviewMode"])
                    }
                    style={{
                      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2371717a' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                    }}
                  >
                    <option value="off">Off (no live strip updates)</option>
                    <option value="metadata">Metadata only (default)</option>
                    <option value="redacted">Redacted snippets</option>
                    <option value="full">Full stream (retained briefly)</option>
                  </select>
                </Field>
                <Button
                  type="button"
                  onClick={() => void saveLivePreview()}
                  className="font-semibold"
                >
                  Save live preview mode
                </Button>
              </div>
            </PageSection>
          </TabsContent>

          <TabsContent value="server" className="mt-0 space-y-12 outline-none">
            <PageSection
              kicker="Network"
              title="Listen &amp; bind"
              description="Whether other devices on your LAN may reach this dashboard. Host and port come from the process environment until you change bind rules here."
              helpContent={help.settingsNetwork}
              helpLabel="LAN bind"
              emphasis
              className="rounded-2xl border border-border/40 bg-gradient-to-b from-muted/[0.14] to-transparent px-4 py-6 sm:px-7 sm:py-8"
            >
              <div className="max-w-2xl space-y-4">
                {cfg ? (
                  <>
                    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border/50 bg-muted/[0.12] px-4 py-3.5 transition-colors hover:bg-muted/20">
                      <input
                        type="checkbox"
                        checked={cfg.serveOnLan ?? true}
                        onChange={(e) => void saveNetwork(e.target.checked)}
                        className="h-4 w-4 rounded border-border"
                      />
                      <span className="text-sm font-medium text-foreground">
                        Allow LAN access (serve on network)
                      </span>
                    </label>
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground">
                      <span>
                        Active{" "}
                        <span className="text-foreground">
                          {cfg.listenHost}:{cfg.listenPort}
                        </span>
                      </span>
                      <span className="text-border">·</span>
                      <span>
                        env HOST{" "}
                        <span className="text-foreground">{cfg.envHost}</span>
                      </span>
                    </div>
                    {cfg.networkRestartPending ? (
                      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
                        Restart the dashboard server so the new bind address
                        takes effect.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Loading server config…
                  </p>
                )}
              </div>
            </PageSection>

            <PageSection
              kicker="Share"
              title="Dashboard URLs"
              description="Use loopback from this machine. LAN rows appear when interfaces expose IPv4 and LAN serving is allowed."
            >
              {cfg ? (
                <div className="max-w-3xl divide-y divide-border/45 overflow-hidden rounded-xl border border-border/45 bg-muted/[0.06]">
                  <div className="flex flex-col gap-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div>
                      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        This machine
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Shown as{" "}
                        <code className="rounded bg-muted/80 px-1 font-mono text-[0.65rem]">
                          127.0.0.1
                        </code>{" "}
                        when the process binds{" "}
                        <code className="rounded bg-muted/80 px-1 font-mono text-[0.65rem]">
                          0.0.0.0
                        </code>
                        .
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:max-w-[min(100%,28rem)] sm:justify-end">
                      <code className="min-w-0 flex-1 break-all rounded-lg bg-background/85 px-3 py-2 font-mono text-[0.75rem] text-foreground ring-1 ring-border/40">
                        {cfg.dashboardLocalUrl}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 shrink-0"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(cfg.dashboardLocalUrl)
                            .then(() => {
                              setNote("Copied dashboard URL.");
                            });
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                  </div>

                  <div className="px-4 py-4">
                    <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      LAN (IPv4)
                    </p>
                    <p className="mt-1 max-w-prose text-xs leading-relaxed text-muted-foreground">
                      Discovered from this host&apos;s interfaces (not{" "}
                      <code className="font-mono text-[0.65rem]">0.0.0.0</code>
                      ). Requires LAN access above and listening on all interfaces or that address.
                    </p>
                    {cfg.dashboardLanUrls.length === 0 ? (
                      <p className="mt-3 text-sm text-muted-foreground">
                        No non-loopback IPv4 found (offline, IPv6-only, or unusual layout).
                      </p>
                    ) : (
                      <ul className="mt-4 space-y-2">
                        {cfg.dashboardLanUrls.map((url) => (
                          <li
                            key={url}
                            className="flex flex-wrap items-start gap-2"
                          >
                            <code className="min-w-0 flex-1 break-all rounded-lg bg-background/85 px-3 py-2 font-mono text-[0.75rem] text-foreground ring-1 ring-border/40">
                              {url}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9 shrink-0"
                              onClick={() => {
                                void navigator.clipboard
                                  .writeText(url)
                                  .then(() => {
                                    setNote("Copied LAN URL.");
                                  });
                              }}
                            >
                              Copy
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {cfg.proxyLanUrls && cfg.proxyLanUrls.length > 0 ? (
                    <div className="px-4 py-4">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        LM proxy on LAN
                      </p>
                      <ul className="mt-3 space-y-2">
                        {cfg.proxyLanUrls.map((url) => (
                          <li
                            key={url}
                            className="flex flex-wrap items-start gap-2"
                          >
                            <code className="min-w-0 flex-1 break-all rounded-lg bg-background/85 px-3 py-2 font-mono text-[0.75rem] text-foreground ring-1 ring-border/40">
                              {url}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9 shrink-0"
                              onClick={() => {
                                void navigator.clipboard
                                  .writeText(url)
                                  .then(() => {
                                    setNote("Copied proxy LAN URL.");
                                  });
                              }}
                            >
                              Copy
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Loading server config…
                </p>
              )}
            </PageSection>

            <PageSection
              kicker="LM Studio"
              title="HTTP proxy &amp; API token"
              description="Optional forward proxy and LM Bearer token. Saved in server preferences; the API never returns the raw token."
              helpContent={help.settingsLmConnectivity}
              helpLabel="Proxy &amp; LM token"
              className="border-t border-border/35 pt-10"
            >
              <div className="max-w-3xl space-y-6">
                {cfg ? (
                  <>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground">Proxy: </span>
                      {cfg.proxyEnabled ? (
                        <>
                          on —{" "}
                          <code className="rounded-md bg-muted/80 px-1.5 py-0.5 font-mono text-[0.7rem] text-foreground">
                            {cfg.proxyLocalUrl ?? `port ${cfg.proxyPort ?? "—"}`}
                          </code>
                        </>
                      ) : (
                        "off"
                      )}
                      <span className="text-muted-foreground/90">
                        {" "}
                        · env default {cfg.envProxyEnabled ? "on" : "off"} port{" "}
                        {cfg.envProxyPort}
                      </span>
                    </p>

                    <Field
                      label="LM Studio HTTP proxy"
                      hint={`Env default: ${cfg.envProxyEnabled ? "on" : "off"} port ${cfg.envProxyPort}. Prefs override: ${cfg.proxyEnabledOverriddenByPrefs ? "yes" : "no"}.`}
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border border-border/50 bg-muted/10 p-3 hover:bg-muted/20">
                          <input
                            type="checkbox"
                            checked={proxyToggle}
                            onChange={(e) => setProxyToggle(e.target.checked)}
                            className="h-4 w-4 shrink-0 rounded border-border"
                          />
                          <span className="text-sm font-medium text-foreground">
                            Enable forward proxy to LM Studio
                          </span>
                        </label>
                        <input
                          type="number"
                          min={1024}
                          max={65535}
                          placeholder="Proxy port"
                          value={proxyPortDraft}
                          onChange={(e) => setProxyPortDraft(e.target.value)}
                          className={cn(inputClass, "w-32 shrink-0")}
                        />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          onClick={() => void saveProxySettings()}
                          className="font-semibold"
                        >
                          Apply proxy settings
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void resetProxyToEnvironment()}
                        >
                          Clear proxy override (use env)
                        </Button>
                      </div>
                    </Field>

                    <Field
                      label="Proxy inbound protection"
                      hint="Basic auth defaults to root / password when enabled and fields empty. Optional shared secret: header x-lm-dash-proxy-key (never forwarded to LM). With Basic on, configure LM Studio API token so the server can attach Bearer upstream."
                    >
                      <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/50 bg-muted/10 p-3 hover:bg-muted/20">
                        <input
                          type="checkbox"
                          checked={proxyBasicAuth}
                          onChange={(e) => setProxyBasicAuth(e.target.checked)}
                          className="h-4 w-4 shrink-0 rounded border-border"
                        />
                        <span className="text-sm font-medium text-foreground">
                          Require HTTP Basic on LM proxy
                        </span>
                      </label>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="text-xs font-medium text-muted-foreground">
                            Basic username
                          </label>
                          <input
                            type="text"
                            autoComplete="off"
                            placeholder="root"
                            value={proxyUserDraft}
                            onChange={(e) => setProxyUserDraft(e.target.value)}
                            className={cn(inputClass, "mt-1")}
                          />
                        </div>
                        <div>
                          <label className="text-xs font-medium text-muted-foreground">
                            Basic password
                          </label>
                          <input
                            type="password"
                            autoComplete="new-password"
                            placeholder={
                              proxyPasswordDirty
                                ? "New password"
                                : "Leave blank to keep; empty on first save uses default"
                            }
                            value={proxyPasswordDraft}
                            onChange={(e) => {
                              setProxyPasswordDraft(e.target.value);
                              setProxyPasswordDirty(true);
                            }}
                            className={cn(inputClass, "mt-1")}
                          />
                        </div>
                      </div>
                      <div className="mt-3">
                        <label className="text-xs font-medium text-muted-foreground">
                          Inbound proxy key (optional)
                        </label>
                        <input
                          type="password"
                          autoComplete="off"
                          placeholder={
                            cfg.proxyInboundKeyConfigured
                              ? "Set new key or clear field and save to remove"
                              : "Requires x-lm-dash-proxy-key on each request"
                          }
                          value={proxyInboundKeyDraft}
                          onChange={(e) => {
                            setProxyInboundKeyDraft(e.target.value);
                            setProxyInboundKeyDirty(true);
                          }}
                          className={cn(inputClass, "mt-1")}
                        />
                        {cfg.proxyInboundKeyConfigured ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            A key is stored; value not shown. Edit above to rotate or clear
                            (save with empty field).
                          </p>
                        ) : null}
                      </div>
                    </Field>

                    <Separator />

                    <Field
                      label="LM Studio API token"
                      hint="LM Studio REST Bearer. Presence only is exposed via the API."
                    >
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder={
                          cfg.hasLmToken
                            ? "Enter new token to replace stored value"
                            : "Enter LM Studio API key"
                        }
                        value={lmTokenDraft}
                        onChange={(e) => setLmTokenDraft(e.target.value)}
                        className={inputClass}
                      />
                      <p className="mt-2 text-xs text-muted-foreground">
                        Effective token: {cfg.hasLmToken ? "present" : "none"}.
                        Stored in prefs:{" "}
                        {cfg.lmApiTokenFromPrefs ? "yes" : "no"}.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          onClick={() => void saveLmStudioToken()}
                          className="font-semibold"
                        >
                          Save token to server
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void clearLmStudioTokenPrefs()}
                        >
                          Clear stored token
                        </Button>
                      </div>
                    </Field>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Loading server config…
                  </p>
                )}
              </div>
            </PageSection>

            <PageSection
              kicker="Parsing"
              title="Live activity &amp; dashboard chat SSE"
              description={
                <>
                  Maps to{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                    LIVE_ACTIVITY_PARSE_STRIDE
                  </code>{" "}
                  and chat SSE line carry. Preferences in{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                    server-prefs.json
                  </code>{" "}
                  override environment like other telemetry fields.
                </>
              }
              className="border-t border-border/35 pt-10"
            >
              <div className="max-w-3xl space-y-5">
                {cfg ? (
                  <>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-mono text-[0.7rem] text-foreground/90">
                        Running: stride {cfg.liveActivityParseStride} · carry{" "}
                        {cfg.chatStreamSseLineCarryMaxChars}
                      </span>
                      <span className="hidden text-border sm:inline">·</span>
                      <span>
                        Env defaults: stride{" "}
                        {cfg.advancedEnvDefaults.liveActivityParseStride}, carry{" "}
                        {cfg.advancedEnvDefaults.chatStreamSseLineCarryMaxChars}
                      </span>
                    </div>
                    {cfg.advancedPrefKeys.length > 0 ? (
                      <p className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-950 dark:text-amber-100/95">
                        Preferences override environment for:{" "}
                        <span className="font-medium">
                          {cfg.advancedPrefKeys.join(", ")}
                        </span>
                      </p>
                    ) : null}
                    <Field
                      label="LIVE_ACTIVITY_PARSE_STRIDE"
                      hint="Parse every Nth SSE data line when a feed supplies chunks (1 = all). Not used by the HTTP proxy."
                    >
                      <input
                        type="number"
                        min={1}
                        max={32}
                        value={advStrideDraft}
                        onChange={(e) => setAdvStrideDraft(e.target.value)}
                        className={cn(inputClass, "max-w-[200px]")}
                      />
                    </Field>
                    <Field
                      label="CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS"
                      hint="Max UTF-8 chars buffered while splitting dashboard chat SSE before a newline."
                    >
                      <input
                        type="number"
                        min={4096}
                        max={2097152}
                        value={advChatStreamCarryDraft}
                        onChange={(e) => setAdvChatStreamCarryDraft(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        onClick={() => void saveAdvancedSettings()}
                        className="font-semibold"
                      >
                        Save advanced settings
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void resetAdvancedToEnvironment()}
                      >
                        Clear advanced overrides (use env)
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Loading server config…</p>
                )}
              </div>
            </PageSection>

            <PageSection
              kicker="Reference"
              title="Process paths &amp; limits"
              description={
                <>
                  Read-only snapshot from environment and{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                    server-prefs.json
                  </code>
                  . URLs and bind address live in the sections above — not repeated here. LM base URL is the REST target for health, sampler, and chat tests (not the dashboard listen port).
                </>
              }
              helpContent={help.settingsProxyDoc}
              helpLabel="Bind vs LM vs proxy"
              className="border-t border-border/35 pt-10"
            >
              {!cfg ? (
                <p className="text-sm text-muted-foreground">Loading server config…</p>
              ) : (
                <ul className="grid max-w-4xl gap-x-8 gap-y-2.5 rounded-xl border border-border/40 bg-muted/[0.06] p-4 font-mono text-[0.72rem] leading-relaxed text-muted-foreground sm:grid-cols-2 sm:p-5">
                  <li className="sm:col-span-2">
                    LM_BASE_URL:{" "}
                    <span className="break-all text-foreground">{cfg.lmBaseUrl}</span>
                  </li>
                  <li className="sm:col-span-2">
                    LMSTUDIO_MODELS_ROOT (resolved):{" "}
                    <span className="break-all text-foreground">{cfg.modelsRoot}</span>
                  </li>
                  <li className="sm:col-span-2">
                    lms binary:{" "}
                    <span className="break-all text-foreground">
                      {cfg.resolvedLmsBinary}
                    </span>
                  </li>
                  <li className="sm:col-span-2">
                    DB path:{" "}
                    <span className="break-all text-foreground">{cfg.dbPath}</span>
                  </li>
                  <li className="sm:col-span-2">
                    CORS_ORIGIN:{" "}
                    <span className="break-all text-foreground">{cfg.corsOrigin}</span>
                  </li>
                  <li>
                    Disk check path:{" "}
                    <span className="break-all text-foreground">
                      {cfg.diskCheckPath ?? "—"}
                    </span>
                  </li>
                  <li>
                    LMS_PATH:{" "}
                    <span className="break-all text-foreground">{cfg.lmsPath ?? "—"}</span>
                  </li>
                  <li className="sm:col-span-2">
                    LM_DASH_POWERMETRICS_PATH:{" "}
                    <span className="break-all text-foreground">
                      {cfg.powermetricsPath ?? "—"}
                    </span>
                  </li>
                  <li className="sm:col-span-2">
                    LM_DASH_MACMON_PATH:{" "}
                    <span className="break-all text-foreground">
                      {cfg.macmonPath ?? "—"}
                    </span>
                  </li>
                  <li className="sm:col-span-2">
                    LM_DASH_ISMC_PATH:{" "}
                    <span className="break-all text-foreground">
                      {cfg.ismcPath ?? "—"}
                    </span>
                  </li>
                  <li>
                    Prompt cache log ingest:{" "}
                    <span className="text-foreground">
                      {cfg.cacheLogIngest ? "on" : "off"}
                    </span>{" "}
                    (env default {cfg.telemetryEnvDefaults.cacheLogIngest ? "on" : "off"})
                  </li>
                  <li>
                    Sample interval: {cfg.sampleIntervalMs} ms (LM poll{" "}
                    {cfg.lmPollIntervalMs} ms) · LMS_PS_CACHE_MS: {cfg.lmsPsCacheMs}{" "}
                    ms
                  </li>
                  <li>Metrics JSON cap: {cfg.metricsJsonMaxChars} chars</li>
                  <li className="sm:col-span-2">
                    LOG_LEVEL:{" "}
                    <span className="text-foreground">{cfg.logLevel}</span> (change in{" "}
                    <code className="rounded bg-muted px-1 font-mono text-[0.65rem]">.env</code>
                    ; restart process)
                  </li>
                  <li className="sm:col-span-2">
                    LOG_FILE:{" "}
                    <span className="break-all text-foreground">
                      {cfg.logFile ?? "—"}
                    </span>{" "}
                    (env only; restart to apply)
                  </li>
                  <li>Retention: {cfg.retentionDays} days</li>
                  <li className="sm:col-span-2">
                    macmon: {cfg.lmDashMacmon} ({cfg.lmDashMacmonIntervalMs} ms) ·
                    powermetrics: {cfg.lmDashPowermetrics} (
                    {cfg.lmDashPowermetricsIntervalMs} ms, fan {cfg.lmDashPowermetricsFan})
                    · ismc: {cfg.lmDashIsmc} ({cfg.lmDashIsmcIntervalMs} ms)
                  </li>
                  <li>
                    Mutations require API key:{" "}
                    {cfg.mutationsRequireApiKey ? "yes" : "no"}
                  </li>
                  {cfg.mutationsRequireApiKey &&
                  cfg.trustPrivateNetworkForApiKey != null ? (
                    <li>
                      LAN auto API key (private ranges):{" "}
                      {cfg.trustPrivateNetworkForApiKey ? "yes" : "no"}
                    </li>
                  ) : null}
                  <li className="sm:col-span-2">
                    Model defaults (server prefs):{" "}
                    <span className="break-all text-foreground">
                      {cfg.defaultLoadOptions
                        ? JSON.stringify(cfg.defaultLoadOptions)
                        : "—"}
                    </span>
                  </li>
                  <li className="sm:col-span-2">
                    Recent model keys:{" "}
                    <span className="break-all text-foreground">
                      {cfg.recentModelKeys?.length
                        ? cfg.recentModelKeys.join(", ")
                        : "—"}
                    </span>
                  </li>
                  <li className="sm:col-span-2">
                    Server appearance default:{" "}
                    <span className="text-foreground">{cfg.themeMode}</span> — client
                    theme is under{" "}
                    <a
                      href="#settings-tab-appearance"
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      Look &amp; feel
                    </a>
                    .
                  </li>
                </ul>
              )}
            </PageSection>

            <PageSection
              kicker="Danger zone"
              title="Clear application memory"
              description="Irreversible: deletes every row in the dashboard SQLite database (hardware samples, events, completion analytics, cache log lines, daily rollups, chat snapshots), clears the in-memory log tail and live-activity cache, and resets related server buffers. Does not delete server-prefs.json, .env, or anything in your browser (theme, UI prefs, stored API key)."
              className="border-t border-destructive/30 pt-10"
            >
              <div className="max-w-3xl space-y-4 rounded-xl border border-destructive/45 bg-destructive/[0.06] p-4 sm:p-5">
                <p className="text-sm font-medium text-destructive">
                  This cannot be undone. Export anything you need before continuing.
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Requires write access (API key when the server enforces one). Type the phrase
                  below exactly, then run the wipe.
                </p>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">
                    Type{" "}
                    <code className="rounded bg-background/80 px-1 py-0.5 font-mono text-[0.7rem] text-foreground">
                      {CLEAR_APPLICATION_MEMORY_CONFIRM}
                    </code>
                  </label>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={dangerMemoryPhrase}
                    onChange={(e) => setDangerMemoryPhrase(e.target.value)}
                    placeholder={CLEAR_APPLICATION_MEMORY_CONFIRM}
                    className={cn(inputClass, "mt-1.5 font-mono text-[0.8rem]")}
                  />
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={
                    clearingMemory || dangerMemoryPhrase !== CLEAR_APPLICATION_MEMORY_CONFIRM
                  }
                  className="font-semibold"
                  onClick={() => void clearApplicationMemoryFromServer()}
                >
                  {clearingMemory ? "Clearing…" : "Clear all dashboard memory"}
                </Button>
              </div>
            </PageSection>
          </TabsContent>

          <TabsContent
            value="telemetry"
            className="mt-0 space-y-6 outline-none"
            id="settings-telemetry"
          >
            <PageSection
              kicker="Server"
              title="Sampling &amp; hardware telemetry"
              description={
                <>
                  Intervals, caps, macOS collectors. Preferences in{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                    server-prefs.json
                  </code>{" "}
                  override environment (
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">LM_*</code>,{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">SAMPLE_*</code>
                  , and related variables).
                </>
              }
              helpContent={help.settingsTelemetry}
              helpLabel="Telemetry"
              emphasis
              className="rounded-2xl border border-border/40 bg-gradient-to-b from-muted/[0.12] to-transparent px-4 py-6 sm:px-7 sm:py-8"
            >
              {cfg ? (
                <TelemetrySettingsPanel
                  cfg={cfg}
                  onUpdated={loadCfg}
                  setNote={setNote}
                  reportError={reportSettingsError}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Loading server config…
                </p>
              )}
            </PageSection>
          </TabsContent>

          <TabsContent value="tools" className="mt-0 space-y-10 outline-none">
            <PageSection
              kicker="Models"
              title="Load defaults"
              description="Edit load-form defaults and recent model keys in server preferences."
              helpContent={help.settingsModelDefaults}
              helpLabel="Model defaults"
              emphasis
              className="rounded-2xl border border-border/40 bg-gradient-to-b from-muted/[0.12] to-transparent px-4 py-6 sm:px-7 sm:py-8"
            >
              <Button variant="outline" asChild className="font-semibold">
                <NavLink
                  to="/models"
                  className="inline-flex items-center gap-2"
                  onClick={() => close()}
                >
                  Open Models
                  <ArrowRight className="h-3.5 w-3.5 opacity-70" />
                </NavLink>
              </Button>
            </PageSection>

            <PageSection
              kicker="Diagnostics"
              title="Chat test &amp; lms server"
              description={
                <>
                  Chat completion smoke test and local{" "}
                  <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">lms</code>{" "}
                  server control.
                </>
              }
              helpContent={help.modelsLoad}
              helpLabel="Chat test"
              className="border-t border-border/35 pt-10"
            >
              <div className="max-w-2xl space-y-4">
                <Field
                  label="Model id"
                  hint="Model id sent to the chat test endpoint."
                >
                  <input
                    value={chatModel}
                    onChange={(e) => setChatModel(e.target.value)}
                    placeholder="e.g. llama-3.1-8b-instruct"
                    className={inputClass}
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void runChatTest()}
                    className="font-semibold"
                  >
                    Send test chat
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void serverAction("/api/lms/server/start")}
                  >
                    lms server start
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => void serverAction("/api/lms/server/stop")}
                  >
                    lms server stop
                  </Button>
                </div>
                {chatOut ? (
                  <pre className="max-h-64 overflow-auto rounded-lg border border-border/60 bg-muted/20 p-3 font-mono text-[0.72rem] leading-relaxed text-foreground">
                    {chatOut}
                  </pre>
                ) : null}
              </div>
            </PageSection>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
