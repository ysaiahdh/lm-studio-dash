import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { ArrowRight, FlaskConical, KeyRound, Palette, ServerCog } from "lucide-react";
import { apiFetch, getApiKey, setApiKey } from "../lib/api";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { useTheme } from "../context/ThemeContext";
import { useUiPrefs } from "../context/UiPrefsContext";
import type { ThemePreference } from "../theme";
import type { ShellStripMode, UiDensity, UiScale } from "../lib/uiPrefs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

type Config = {
  lmBaseUrl: string;
  hasLmToken: boolean;
  sampleIntervalMs: number;
  retentionDays: number;
  proxyEnabled: boolean;
  proxyPort: number | null;
  requireApiKeyForReads: boolean;
  mutationsRequireApiKey: boolean;
  serveOnLan: boolean;
  listenHost: string;
  listenPort: number;
  envHost: string;
  networkRestartPending: boolean;
  themeMode: "system" | "light" | "dark";
  resolvedLmsBinary: string;
  livePreviewMode: "metadata" | "redacted" | "full";
};

const inputClass =
  "mt-1.5 flex h-10 w-full rounded-lg border border-border/80 bg-background/90 px-3 py-2 text-sm text-foreground shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/45 focus-visible:ring-2 focus-visible:ring-primary/25";

const selectClass = cn(inputClass, "cursor-pointer appearance-none bg-[length:1rem] bg-[right_0.65rem_center] bg-no-repeat pr-10");

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium tracking-tight text-foreground">{label}</div>
        {hint ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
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

export default function Settings() {
  const reportError = useReportError();
  const { preference, setPreference } = useTheme();
  const { prefs, setPrefs } = useUiPrefs();
  const [keyInput, setKeyInput] = useState(getApiKey());
  const [cfg, setCfg] = useState<Config | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [chatModel, setChatModel] = useState("");
  const [chatOut, setChatOut] = useState<string | null>(null);
  const [liveMode, setLiveMode] = useState<Config["livePreviewMode"]>("metadata");

  useEffect(() => {
    setKeyInput(getApiKey());
  }, []);

  const loadCfg = async () => {
    try {
      const c = await apiFetch<Config>("/api/config");
      setCfg(c);
      setLiveMode(c.livePreviewMode ?? "metadata");
    } catch (e) {
      reportError(e instanceof Error ? e.message : String(e), { title: "Settings" });
    }
  };

  useEffect(() => {
    void loadCfg();
  }, []);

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
      reportError(e instanceof Error ? e.message : String(e), { title: "Settings" });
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
      setNote(res.message ?? (res.restartRequired ? "Saved. Restart required." : "Saved."));
    } catch (e) {
      reportError(e instanceof Error ? e.message : String(e), { title: "Settings" });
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
      reportError(e instanceof Error ? e.message : String(e), { title: "Settings" });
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
        }
      );
      setChatOut(JSON.stringify(res, null, 2));
    } catch (e) {
      reportError(e instanceof Error ? e.message : String(e), { title: "Chat test" });
    }
  };

  const hostHint =
    typeof window !== "undefined" ? window.location.hostname : "this-mac";

  return (
    <div className="relative mx-auto max-w-4xl px-4 pb-20 pt-8 md:px-8 md:pt-12">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[min(52vh,420px)] bg-[radial-gradient(ellipse_90%_60%_at_50%_-15%,hsl(var(--primary)/0.14),transparent_55%)]"
        aria-hidden
      />
      <div className="relative space-y-10">
        <header className="space-y-2">
          <p className="font-display text-[0.65rem] font-bold uppercase tracking-[0.22em] text-primary/90">
            Control plane
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground md:text-[2.35rem]">
            Settings
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground md:text-[0.95rem]">
            Shape how the console looks and behaves in this browser, manage access, and inspect how the server is wired
            to LM Studio.
          </p>
        </header>

        <Tabs defaultValue="appearance" className="w-full space-y-6">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl border border-border/60 bg-muted/25 p-1 sm:grid-cols-4">
            <TabsTrigger
              value="appearance"
              className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm"
              id="settings-tab-appearance"
            >
              <Palette className="h-3.5 w-3.5 opacity-80" />
              Look &amp; feel
            </TabsTrigger>
            <TabsTrigger value="access" className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm" id="settings-tab-access">
              <KeyRound className="h-3.5 w-3.5 opacity-80" />
              Access
            </TabsTrigger>
            <TabsTrigger value="server" className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm" id="settings-tab-server">
              <ServerCog className="h-3.5 w-3.5 opacity-80" />
              Server
            </TabsTrigger>
            <TabsTrigger value="tools" className="gap-1.5 rounded-lg py-2 text-xs sm:text-sm" id="settings-tab-tools">
              <FlaskConical className="h-3.5 w-3.5 opacity-80" />
              Tools
            </TabsTrigger>
          </TabsList>

          {note ? (
            <p className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-sm text-foreground">{note}</p>
          ) : null}

          <TabsContent value="appearance" className="mt-0 space-y-6 outline-none" id="settings-appearance">
            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Appearance</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Theme, typography scale, motion, and layout density stay on this device unless synced with an API
                      key.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsInterface} label="Interface preferences" />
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
                  hint="Controls padding and gaps across cards and the main column — stored in localStorage."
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
                  hint="Controls how much live data from /api/overview/dashboard appears in the bottom status bar. Hidden stops polling entirely. Compact shows less detail there."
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
                    onChange={(e) => setPrefs({ reduceMotion: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary/30"
                  />
                  <span>
                    <span className="text-sm font-medium text-foreground">Reduce motion</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Shortens decorative transitions and animations in the shell.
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
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="access" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Browser API key</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Sent as <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.7rem]">X-API-Key</code> on
                      each request. Never leaves this origin except to your dashboard server.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsApiKey} label="About API access" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <Field label="Key" hint="Mutations require server API_KEY. Reads can require the same key via env.">
                  <input
                    type="password"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    autoComplete="off"
                    className={inputClass}
                    placeholder="Paste key…"
                  />
                </Field>
                <Button type="button" onClick={saveKey} className="font-semibold">
                  Save in this browser
                </Button>
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Live preview privacy</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Controls how much streamed completion text is retained for the Overview strip when traffic flows
                      through the dashboard proxy.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsLivePreview} label="About live preview" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <Field label="Retention mode">
                  <select
                    className={selectClass}
                    value={liveMode}
                    onChange={(e) => setLiveMode(e.target.value as Config["livePreviewMode"])}
                    style={{
                      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2371717a' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                    }}
                  >
                    <option value="metadata">Metadata only (default)</option>
                    <option value="redacted">Redacted snippets</option>
                    <option value="full">Full stream (retained briefly)</option>
                  </select>
                </Field>
                <Button type="button" onClick={() => void saveLivePreview()} className="font-semibold">
                  Save live preview mode
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="server" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Network bind</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Choose whether the dashboard listens on LAN interfaces or loopback only.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsNetwork} label="About LAN bind" />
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
                      <span className="text-sm font-medium text-foreground">Allow LAN access (serve on network)</span>
                    </label>
                    <div className="rounded-lg border border-border/40 bg-muted/10 p-3 font-mono text-xs leading-relaxed text-muted-foreground">
                      <div>
                        Active bind:{" "}
                        <span className="text-foreground">
                          {cfg.listenHost}:{cfg.listenPort}
                        </span>
                      </div>
                      <div className="mt-1">
                        env HOST: <span className="text-foreground">{cfg.envHost}</span>
                      </div>
                    </div>
                    {cfg.networkRestartPending ? (
                      <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
                        Restart the dashboard server so the new bind address takes effect.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Loading server config…</p>
                )}
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Server snapshot</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Read-only view of how this Node process is configured. Values come from environment and{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">server-prefs.json</code>.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsProxyDoc} label="LM URL vs bind vs proxy" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li>
                    <strong className="text-foreground/90">LM base URL</strong> — where the server calls LM Studio REST
                    for health, sampler, and chat tests.
                  </li>
                  <li>
                    <strong className="text-foreground/90">Dashboard bind</strong> — where the UI/API listen; separate
                    from LM Studio&apos;s own port.
                  </li>
                  <li>
                    <strong className="text-foreground/90">Optional proxy</strong> — forwards to LM Studio and records
                    completions for analytics.
                  </li>
                </ul>
                {cfg ? (
                  <ul className="space-y-1.5 rounded-lg border border-border/40 bg-muted/10 p-4 font-mono text-[0.72rem] leading-relaxed text-muted-foreground">
                    <li>
                      LM_BASE_URL: <span className="break-all text-foreground">{cfg.lmBaseUrl}</span>
                    </li>
                    <li>
                      lms binary: <span className="break-all text-foreground">{cfg.resolvedLmsBinary}</span>
                    </li>
                    <li>LM API token: {cfg.hasLmToken ? "configured" : "not set"}</li>
                    <li>Sample interval: {cfg.sampleIntervalMs} ms</li>
                    <li>Retention: {cfg.retentionDays} days</li>
                    <li>Mutations require API key: {cfg.mutationsRequireApiKey ? "yes" : "no"}</li>
                    <li>Reads require API key: {cfg.requireApiKeyForReads ? "yes" : "no"}</li>
                    <li>
                      Server appearance default:{" "}
                      <span className="text-foreground">{cfg.themeMode}</span> — client theme is under{" "}
                      <a href="#settings-tab-appearance" className="text-primary underline-offset-2 hover:underline">
                        Look &amp; feel
                      </a>
                      .
                    </li>
                    <li>
                      Proxy: {cfg.proxyEnabled ? `enabled (port ${cfg.proxyPort ?? "—"})` : "disabled"}
                    </li>
                  </ul>
                ) : null}
                <div className="rounded-lg border border-dashed border-border/60 bg-background/50 p-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Proxy base (hint)</p>
                  <pre className="mt-2 overflow-x-auto font-mono text-[0.72rem] text-foreground">
                    http://{hostHint}:{cfg?.proxyPort ?? "<PROXY_PORT>"}
                  </pre>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="tools" className="mt-0 space-y-6 outline-none">
            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Model defaults</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Load-form defaults and recent model keys live in server preferences.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.settingsModelDefaults} label="About model defaults" />
                </div>
              </CardHeader>
              <CardContent className="p-5 pt-6 sm:p-6">
                <Button variant="outline" asChild className="font-semibold">
                  <NavLink to="/models" className="inline-flex items-center gap-2">
                    Open Models
                    <ArrowRight className="h-3.5 w-3.5 opacity-70" />
                  </NavLink>
                </Button>
              </CardContent>
            </Card>

            <Card className="overflow-hidden border-border/70 shadow-md">
              <CardHeader className="border-b border-border/50 bg-gradient-to-br from-muted/30 to-transparent pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Diagnostics</h2>
                    <CardDescription className="mt-1 text-xs leading-relaxed sm:text-sm">
                      Exercise LM Studio chat completions and manage the local <code className="font-mono text-[0.7rem]">lms</code>{" "}
                      server process.
                    </CardDescription>
                  </div>
                  <PanelHelp content={help.modelsLoad} label="About chat test" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-5 pt-6 sm:p-6">
                <Field label="Model id" hint="Passed to the chat test endpoint as the model identifier.">
                  <input
                    value={chatModel}
                    onChange={(e) => setChatModel(e.target.value)}
                    placeholder="e.g. llama-3.1-8b-instruct"
                    className={inputClass}
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => void runChatTest()} className="font-semibold">
                    Send test chat
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => void serverAction("/api/lms/server/start")}>
                    lms server start
                  </Button>
                  <Button type="button" variant="destructive" onClick={() => void serverAction("/api/lms/server/stop")}>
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
