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
import { PanelHelp } from "../components/PanelHelp";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { toErrMessage } from "../lib/errors";
import {
  TelemetrySettingsPanel,
  type TelemetryEnvDefaults,
  type TelemetryPrefKey,
  type TriMode,
} from "../components/TelemetrySettingsPanel";

type AdvancedEnvDefaults = {
  liveActivityParseStride: number;
  proxyNonSseRecordMaxBytes: number;
  proxySseLineCarryMaxChars: number;
  proxySseDataJsonMaxBytes: number;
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
  proxyNonSseRecordMaxBytes: number;
  proxySseLineCarryMaxChars: number;
  proxySseDataJsonMaxBytes: number;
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
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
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
  const [lmTokenDraft, setLmTokenDraft] = useState("");
  const [advStrideDraft, setAdvStrideDraft] = useState("");
  const [advNonSseDraft, setAdvNonSseDraft] = useState("");
  const [advSseCarryDraft, setAdvSseCarryDraft] = useState("");
  const [advSseJsonDraft, setAdvSseJsonDraft] = useState("");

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
    setProxyPortDraft(
      cfg.proxyPort != null
        ? String(cfg.proxyPort)
        : cfg.envProxyPort != null
          ? String(cfg.envProxyPort)
          : "",
    );
    setAdvStrideDraft(String(cfg.liveActivityParseStride));
    setAdvNonSseDraft(String(cfg.proxyNonSseRecordMaxBytes));
    setAdvSseCarryDraft(String(cfg.proxySseLineCarryMaxChars));
    setAdvSseJsonDraft(String(cfg.proxySseDataJsonMaxBytes));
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
      const res = await apiFetch<{
        ok: boolean;
        proxyEnabled: boolean;
        proxyPort: number | null;
        proxyLocalUrl: string | null;
      }>("/api/settings/proxy", {
        method: "POST",
        json: {
          proxyEnabled: proxyToggle,
          ...(portNum !== undefined ? { proxyPort: portNum } : {}),
        },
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
    const nonSse = Number(advNonSseDraft);
    const sseCarry = Number(advSseCarryDraft);
    const sseJson = Number(advSseJsonDraft);
    if (!Number.isFinite(stride) || stride < 1 || stride > 32) {
      reportError("LIVE_ACTIVITY_PARSE_STRIDE must be 1–32.", { title: "Settings" });
      return;
    }
    if (!Number.isFinite(nonSse) || nonSse < 4096 || nonSse > 16_777_216) {
      reportError("PROXY_NON_SSE_RECORD_MAX_BYTES must be 4096–16777216.", {
        title: "Settings",
      });
      return;
    }
    if (!Number.isFinite(sseCarry) || sseCarry < 4096 || sseCarry > 2_097_152) {
      reportError("PROXY_SSE_LINE_CARRY_MAX_CHARS must be 4096–2097152.", {
        title: "Settings",
      });
      return;
    }
    if (!Number.isFinite(sseJson) || sseJson < 256 || sseJson > 16_777_216) {
      reportError("PROXY_SSE_DATA_JSON_MAX_BYTES must be 256–16777216.", {
        title: "Settings",
      });
      return;
    }
    try {
      await apiFetch("/api/settings/advanced", {
        method: "POST",
        json: {
          liveActivityParseStride: stride,
          proxyNonSseRecordMaxBytes: nonSse,
          proxySseLineCarryMaxChars: sseCarry,
          proxySseDataJsonMaxBytes: sseJson,
        },
      });
      setNote("Saved advanced proxy / live-activity settings to server preferences.");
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

  const hostHint =
    typeof window !== "undefined" ? window.location.hostname : "this-mac";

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
            className="mt-0 space-y-6 outline-none"
            id="settings-appearance"
          >
            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Appearance
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Theme, type size, motion, and layout density. Theme can sync to
                      the server when an API key is saved; other choices stay in this
                      browser.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsInterface}
                    label="Interface preferences"
                  />
                </div>
              </CardHeader>
              <CardContent className="grid gap-8 p-5 pt-6 sm:p-6">
                <Field
                  label="Color theme"
                  hint="Auto follows the OS. With a saved API key, your choice can sync to server preferences for new sessions."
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
                  hint="Padding and spacing for cards and the main column. Stored in this browser only."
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
                  hint="Scales the root font size for better readability without changing server data."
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
                  hint="How much live data appears in the bottom status bar (from /api/overview/dashboard). Hidden stops polling that strip. Compact shows fewer chips."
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
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Shortens decorative transitions and animations in the
                      shell.
                    </span>
                  </span>
                </label>
                <Separator />
                <Field
                  label="Default Activity window"
                  hint="Used when you open Activity. Reload that page after changing."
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
                  hint="Max rows for Models plus sessions / conversations API queries (10–500). Tables scroll when longer than the visible row budget below."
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
                  hint="Approximate number of data rows visible before vertical scroll (3–30). Capped by the row cap."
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
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="access" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Browser API key
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Sent as{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.7rem]">
                        X-API-Key
                      </code>{" "}
                      on each request. Never leaves this origin except to your
                      dashboard server.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsApiKey}
                    label="About API access"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <Field
                  label="Key"
                  hint="When the server sets API_KEY, requests need a matching key unless you use loopback or trusted-LAN auto-injection (see .env.example). With no API_KEY on the server, protect the port with a firewall."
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
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Live preview privacy
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      How much streamed completion text is kept for the Overview live
                      strip when traffic uses the dashboard proxy. Choose Off to skip
                      in-memory live strip updates only (completion usage rollup for the
                      DB still runs on the proxy).
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsLivePreview}
                    label="About live preview"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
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
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="server" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Network bind
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Choose whether the dashboard listens on LAN interfaces or
                      loopback only.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsNetwork}
                    label="About LAN bind"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                {cfg ? (
                  <>
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/50 bg-muted/10 p-3 hover:bg-muted/20">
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
                    <div className="rounded-lg border border-border/40 bg-muted/10 p-3 font-mono text-xs leading-relaxed text-muted-foreground">
                      <div>
                        Active bind:{" "}
                        <span className="text-foreground">
                          {cfg.listenHost}:{cfg.listenPort}
                        </span>
                      </div>
                      <div className="mt-1">
                        env HOST:{" "}
                        <span className="text-foreground">{cfg.envHost}</span>
                      </div>
                    </div>
                    {cfg.networkRestartPending ? (
                      <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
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
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      LM Studio proxy and API token
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Toggle the optional forward proxy and set the LM Studio
                      Bearer token. Preferences are saved next to the database;
                      the API never returns the raw token.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsLmConnectivity}
                    label="About proxy and LM token"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-5 p-5 pt-6 sm:p-6">
                {cfg ? (
                  <>
                    <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                        This machine (loopback)
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <code className="break-all rounded-md bg-background/80 px-2 py-1 font-mono text-[0.75rem] text-foreground">
                          {cfg.dashboardLocalUrl}
                        </code>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8"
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
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        Shown as{" "}
                        <code className="rounded bg-muted px-1 font-mono text-[0.65rem]">
                          127.0.0.1
                        </code>{" "}
                        when the process binds{" "}
                        <code className="rounded bg-muted px-1 font-mono text-[0.65rem]">
                          0.0.0.0
                        </code>
                        .
                      </p>
                    </div>

                    <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                      <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                        LAN (IPv4) — other devices on your network
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Discovered from this host&apos;s interfaces (not{" "}
                        <code className="font-mono text-[0.65rem]">
                          0.0.0.0
                        </code>
                        ). Works when{" "}
                        <span className="font-medium text-foreground/90">
                          Allow LAN access
                        </span>{" "}
                        is on and the server listens on all interfaces (or on
                        that IP).
                      </p>
                      {cfg.dashboardLanUrls.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          No non-loopback IPv4 found (offline, or IPv6-only /
                          unusual layout).
                        </p>
                      ) : (
                        <ul className="mt-3 space-y-2">
                          {cfg.dashboardLanUrls.map((url) => (
                            <li
                              key={url}
                              className="flex flex-wrap items-start gap-2"
                            >
                              <code className="min-w-0 flex-1 break-all rounded-md bg-background/80 px-2 py-1 font-mono text-[0.75rem] text-foreground">
                                {url}
                              </code>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0"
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
                      <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                        <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                          LAN (IPv4) — LM proxy
                        </p>
                        <ul className="mt-2 space-y-2">
                          {cfg.proxyLanUrls.map((url) => (
                            <li
                              key={url}
                              className="flex flex-wrap items-start gap-2"
                            >
                              <code className="min-w-0 flex-1 break-all rounded-md bg-background/80 px-2 py-1 font-mono text-[0.75rem] text-foreground">
                                {url}
                              </code>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0"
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

                    <Field
                      label="LM Studio HTTP proxy"
                      hint={`Environment default is ${cfg.envProxyEnabled ? "on" : "off"} on port ${cfg.envProxyPort}. Prefs override active: ${cfg.proxyEnabledOverriddenByPrefs ? "yes" : "no"}.`}
                    >
                      <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/50 bg-muted/10 p-3 hover:bg-muted/20">
                        <input
                          type="checkbox"
                          checked={proxyToggle}
                          onChange={(e) => setProxyToggle(e.target.checked)}
                          className="h-4 w-4 rounded border-border"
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
                        className={cn(inputClass, "mt-2 max-w-[200px]")}
                      />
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

                    <Separator />

                    <Field
                      label="LM Studio API token"
                      hint="Bearer token for LM Studio REST (sampler, chat test, and LM-backed routes). Only presence is reported over the API."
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
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Proxy buffers &amp; live activity parse
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Maps to{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        LIVE_ACTIVITY_PARSE_STRIDE
                      </code>
                      ,{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        PROXY_NON_SSE_RECORD_MAX_BYTES
                      </code>
                      ,{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        PROXY_SSE_LINE_CARRY_MAX_CHARS
                      </code>
                      ,{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        PROXY_SSE_DATA_JSON_MAX_BYTES
                      </code>
                      . Prefs merge over environment like telemetry.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                {cfg ? (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Env defaults: stride {cfg.advancedEnvDefaults.liveActivityParseStride} ·
                      non-SSE cap {cfg.advancedEnvDefaults.proxyNonSseRecordMaxBytes} bytes · SSE
                      carry {cfg.advancedEnvDefaults.proxySseLineCarryMaxChars} chars · SSE JSON cap{" "}
                      {cfg.advancedEnvDefaults.proxySseDataJsonMaxBytes} bytes.
                      {cfg.advancedPrefKeys.length > 0
                        ? ` Prefs override: ${cfg.advancedPrefKeys.join(", ")}.`
                        : " No prefs override."}
                    </p>
                    <Field
                      label="LIVE_ACTIVITY_PARSE_STRIDE"
                      hint="Parse every Nth completion SSE data line for Overview live strip (1 = all)."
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
                      label="PROXY_NON_SSE_RECORD_MAX_BYTES"
                      hint="Max bytes buffered when recording non-SSE completion JSON via proxy."
                    >
                      <input
                        type="number"
                        min={4096}
                        max={16777216}
                        value={advNonSseDraft}
                        onChange={(e) => setAdvNonSseDraft(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <Field
                      label="PROXY_SSE_LINE_CARRY_MAX_CHARS"
                      hint="Max UTF-8 carry when an SSE line has no newline yet."
                    >
                      <input
                        type="number"
                        min={4096}
                        max={2097152}
                        value={advSseCarryDraft}
                        onChange={(e) => setAdvSseCarryDraft(e.target.value)}
                        className={inputClass}
                      />
                    </Field>
                    <Field
                      label="PROXY_SSE_DATA_JSON_MAX_BYTES"
                      hint="Skip JSON.parse for a completion SSE data line when UTF-8 payload exceeds this (rollup + live strip miss that line)."
                    >
                      <input
                        type="number"
                        min={256}
                        max={16777216}
                        value={advSseJsonDraft}
                        onChange={(e) => setAdvSseJsonDraft(e.target.value)}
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
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Server snapshot
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Read-only view of how this Node process is configured.
                      Values come from environment and{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        server-prefs.json
                      </code>
                      .
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsProxyDoc}
                    label="LM URL vs bind vs proxy"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li>
                    <strong className="text-foreground/90">LM base URL</strong>{" "}
                    — where the server calls LM Studio REST for health, sampler,
                    and chat tests.
                  </li>
                  <li>
                    <strong className="text-foreground/90">
                      Dashboard bind
                    </strong>{" "}
                    — where the UI/API listen; separate from LM Studio&apos;s
                    own port.
                  </li>
                  <li>
                    <strong className="text-foreground/90">
                      Optional proxy
                    </strong>{" "}
                    — forwards to LM Studio and records completions for
                    analytics.
                  </li>
                </ul>
                {cfg ? (
                  <ul className="space-y-1.5 rounded-lg border border-border/40 bg-muted/10 p-4 font-mono text-[0.72rem] leading-relaxed text-muted-foreground">
                    <li>
                      Dashboard (this machine):{" "}
                      <span className="break-all text-foreground">
                        {cfg.dashboardLocalUrl}
                      </span>
                    </li>
                    <li>
                      LAN IPv4 URLs:{" "}
                      {cfg.dashboardLanUrls.length ? (
                        <span className="break-all text-foreground">
                          {cfg.dashboardLanUrls.join(", ")}
                        </span>
                      ) : (
                        <span className="text-foreground">none detected</span>
                      )}
                    </li>
                    <li>
                      LMSTUDIO_MODELS_ROOT (resolved):{" "}
                      <span className="break-all text-foreground">{cfg.modelsRoot}</span>
                    </li>
                    <li>
                      LM_BASE_URL:{" "}
                      <span className="break-all text-foreground">
                        {cfg.lmBaseUrl}
                      </span>
                    </li>
                    <li>
                      lms binary:{" "}
                      <span className="break-all text-foreground">
                        {cfg.resolvedLmsBinary}
                      </span>
                    </li>
                    <li>
                      DB path:{" "}
                      <span className="break-all text-foreground">{cfg.dbPath}</span>
                    </li>
                    <li>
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
                    <li>
                      LM_DASH_POWERMETRICS_PATH:{" "}
                      <span className="break-all text-foreground">
                        {cfg.powermetricsPath ?? "—"}
                      </span>
                    </li>
                    <li>
                      LM_DASH_MACMON_PATH:{" "}
                      <span className="break-all text-foreground">
                        {cfg.macmonPath ?? "—"}
                      </span>
                    </li>
                    <li>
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
                      LM API token: {cfg.hasLmToken ? "configured" : "not set"}{" "}
                      (prefs: {cfg.lmApiTokenFromPrefs ? "yes" : "no"})
                    </li>
                    <li>
                      Sample interval: {cfg.sampleIntervalMs} ms (LM poll{" "}
                      {cfg.lmPollIntervalMs} ms) · LMS_PS_CACHE_MS: {cfg.lmsPsCacheMs} ms
                    </li>
                    <li>Metrics JSON cap: {cfg.metricsJsonMaxChars} chars</li>
                    <li>
                      LIVE_ACTIVITY_PARSE_STRIDE (effective):{" "}
                      <span className="text-foreground">{cfg.liveActivityParseStride}</span>
                    </li>
                    <li>
                      PROXY_NON_SSE_RECORD_MAX_BYTES (effective):{" "}
                      <span className="text-foreground">{cfg.proxyNonSseRecordMaxBytes}</span>
                    </li>
                    <li>
                      PROXY_SSE_LINE_CARRY_MAX_CHARS (effective):{" "}
                      <span className="text-foreground">{cfg.proxySseLineCarryMaxChars}</span>
                    </li>
                    <li>
                      PROXY_SSE_DATA_JSON_MAX_BYTES (effective):{" "}
                      <span className="text-foreground">{cfg.proxySseDataJsonMaxBytes}</span>
                    </li>
                    <li>
                      LOG_LEVEL:{" "}
                      <span className="text-foreground">{cfg.logLevel}</span> (change in{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.65rem]">.env</code>
                      ; restart process)
                    </li>
                    <li>
                      LOG_FILE:{" "}
                      <span className="break-all text-foreground">
                        {cfg.logFile ?? "—"}
                      </span>{" "}
                      (env only; restart to apply)
                    </li>
                    <li>Retention: {cfg.retentionDays} days</li>
                    <li>
                      macmon: {cfg.lmDashMacmon} ({cfg.lmDashMacmonIntervalMs}{" "}
                      ms) · powermetrics: {cfg.lmDashPowermetrics} (
                      {cfg.lmDashPowermetricsIntervalMs} ms, fan{" "}
                      {cfg.lmDashPowermetricsFan}) · ismc: {cfg.lmDashIsmc} (
                      {cfg.lmDashIsmcIntervalMs} ms)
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
                    <li>
                      Model defaults (server prefs):{" "}
                      <span className="break-all text-foreground">
                        {cfg.defaultLoadOptions
                          ? JSON.stringify(cfg.defaultLoadOptions)
                          : "—"}
                      </span>
                    </li>
                    <li>
                      Recent model keys:{" "}
                      <span className="break-all text-foreground">
                        {cfg.recentModelKeys?.length
                          ? cfg.recentModelKeys.join(", ")
                          : "—"}
                      </span>
                    </li>
                    <li>
                      Dashboard bind:{" "}
                      <span className="text-foreground">
                        {cfg.listenHost}:{cfg.listenPort}
                      </span>{" "}
                      (env PORT / HOST; restart if changed)
                    </li>
                    <li>
                      Server appearance default:{" "}
                      <span className="text-foreground">{cfg.themeMode}</span> —
                      client theme is under{" "}
                      <a
                        href="#settings-tab-appearance"
                        className="text-primary underline-offset-2 hover:underline"
                      >
                        Look &amp; feel
                      </a>
                      .
                    </li>
                    <li>
                      Proxy:{" "}
                      {cfg.proxyEnabled
                        ? `enabled (${cfg.proxyLocalUrl ?? `port ${cfg.proxyPort ?? "—"}`})`
                        : "disabled"}{" "}
                      (env default {cfg.envProxyEnabled ? "on" : "off"}, port{" "}
                      {cfg.envProxyPort})
                    </li>
                  </ul>
                ) : null}
                {cfg ? (
                  <div className="rounded-lg border border-dashed border-border/60 bg-background/50 p-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Proxy base (hint)
                    </p>
                    <pre className="mt-2 overflow-x-auto font-mono text-[0.72rem] text-foreground">
                      {cfg.proxyLocalUrl ??
                        `http://${hostHint}:${cfg.proxyPort ?? "<PROXY_PORT>"}`}
                    </pre>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent
            value="telemetry"
            className="mt-0 space-y-6 outline-none"
            id="settings-telemetry"
          >
            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Sampling &amp; hardware telemetry
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Tune intervals, caps, and optional macOS collectors.
                      Values merge{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        server-prefs.json
                      </code>{" "}
                      over process environment; each field shows its matching{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        LM_*
                      </code>{" "}
                      /{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        SAMPLE_*
                      </code>{" "}
                      /{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">
                        LM_DASH_CACHE_LOG_INGEST
                      </code>{" "}
                      variable.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsTelemetry}
                    label="About telemetry settings"
                  />
                </div>
              </CardHeader>
              <CardContent className="p-5 pt-2 sm:p-6 sm:pt-3">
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
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="tools" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Model defaults
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Load-form defaults and recent model keys live in server
                      preferences.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.settingsModelDefaults}
                    label="About model defaults"
                  />
                </div>
              </CardHeader>
              <CardContent className="p-5 pt-6 sm:p-6">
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
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
              <CardHeader className="border-b border-border/35 bg-transparent pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
                      Diagnostics
                    </h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Exercise LM Studio chat completions and manage the local{" "}
                      <code className="font-mono text-[0.7rem]">lms</code>{" "}
                      server process.
                    </CardDescription>
                  </div>
                  <PanelHelp
                    content={help.modelsLoad}
                    label="About chat test"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <Field
                  label="Model id"
                  hint="Passed to the chat test endpoint as the model identifier."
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
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
