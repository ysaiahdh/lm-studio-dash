import { useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "../lib/api";
import { toErrMessage } from "../lib/errors";
import { help } from "../lib/helpCopy";
import { PanelHelp, type PanelHelpContent } from "./PanelHelp";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export type TriMode = "off" | "on" | "auto";

export type TelemetryEnvDefaults = {
  sampleIntervalMs: number;
  lmPollIntervalMs: number;
  metricsJsonMaxChars: number;
  lmsPsCacheMs: number;
  lmDashPowermetrics: TriMode;
  lmDashPowermetricsIntervalMs: number;
  lmDashPowermetricsFan: TriMode;
  lmDashIsmc: TriMode;
  lmDashIsmcIntervalMs: number;
  lmDashIsmcPath: string | null;
  lmDashMacmon: TriMode;
  lmDashMacmonIntervalMs: number;
  lmDashMacmonUrl: string | null;
  lmDashMacmonSampleMs: number;
  lmDashMacmonPipeSamples: number;
  retentionDays: number;
  cacheLogIngest: boolean;
};

export type TelemetryPrefKey = Exclude<
  keyof TelemetryEnvDefaults,
  "lmDashIsmc" | "lmDashIsmcIntervalMs" | "lmDashIsmcPath"
>;

export type TelemetryFormConfig = {
  sampleIntervalMs: number;
  lmPollIntervalMs: number;
  metricsJsonMaxChars: number;
  lmsPsCacheMs: number;
  lmDashPowermetrics: TriMode;
  lmDashPowermetricsIntervalMs: number;
  lmDashPowermetricsFan: TriMode;
  lmDashMacmon: TriMode;
  lmDashMacmonIntervalMs: number;
  lmDashMacmonUrl: string | null;
  lmDashMacmonSampleMs: number;
  lmDashMacmonPipeSamples: number;
  retentionDays: number;
  cacheLogIngest: boolean;
  telemetryEnvDefaults: TelemetryEnvDefaults;
  telemetryPrefKeys: TelemetryPrefKey[];
};

export type TelemetryDraft = {
  sampleIntervalMs: number;
  lmPollIntervalMs: number;
  metricsJsonMaxChars: number;
  lmsPsCacheMs: number;
  lmDashPowermetrics: TriMode;
  lmDashPowermetricsIntervalMs: number;
  lmDashPowermetricsFan: TriMode;
  lmDashMacmon: TriMode;
  lmDashMacmonIntervalMs: number;
  lmDashMacmonUrl: string;
  lmDashMacmonSampleMs: number;
  lmDashMacmonPipeSamples: number;
  retentionDays: number;
  cacheLogIngest: boolean;
};

function draftFromCfg(c: TelemetryFormConfig): TelemetryDraft {
  return {
    sampleIntervalMs: c.sampleIntervalMs,
    lmPollIntervalMs: c.lmPollIntervalMs,
    metricsJsonMaxChars: c.metricsJsonMaxChars,
    lmsPsCacheMs: c.lmsPsCacheMs,
    lmDashPowermetrics: c.lmDashPowermetrics,
    lmDashPowermetricsIntervalMs: c.lmDashPowermetricsIntervalMs,
    lmDashPowermetricsFan: c.lmDashPowermetricsFan,
    lmDashMacmon: c.lmDashMacmon,
    lmDashMacmonIntervalMs: c.lmDashMacmonIntervalMs,
    lmDashMacmonUrl: c.lmDashMacmonUrl ?? "",
    lmDashMacmonSampleMs: c.lmDashMacmonSampleMs,
    lmDashMacmonPipeSamples: c.lmDashMacmonPipeSamples,
    retentionDays: c.retentionDays,
    cacheLogIngest: c.cacheLogIngest,
  };
}

function normUrl(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function matchesEnv(
  key: TelemetryPrefKey,
  draft: TelemetryDraft,
  env: TelemetryEnvDefaults
): boolean {
  switch (key) {
    case "lmDashMacmonUrl":
      return normUrl(draft.lmDashMacmonUrl) === normUrl(env.lmDashMacmonUrl);
    default: {
      const d = draft[key];
      const e = env[key];
      return d === e;
    }
  }
}

const inputClass =
  "mt-1.5 flex h-10 w-full max-w-xs rounded-lg border border-border/80 bg-background/90 px-3 py-2 text-sm text-foreground shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/45 focus-visible:ring-2 focus-visible:ring-primary/25";

function TelemetryField({
  label,
  hint,
  helpContent,
  helpLabel,
  children,
}: {
  label: ReactNode;
  hint?: string;
  helpContent?: PanelHelpContent;
  helpLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-medium tracking-tight text-foreground">
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">{label}</span>
          {helpContent && helpLabel ? <PanelHelp content={helpContent} label={helpLabel} /> : null}
        </div>
        {hint ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

function EnvLine({ name, def }: { name: string; def: string | number | TriMode | null }) {
  const shown =
    def === null || def === ""
      ? "—"
      : typeof def === "string" && def.length === 0
        ? "—"
        : String(def);
  return (
    <p className="text-[0.7rem] leading-relaxed text-muted-foreground">
      <code className="rounded bg-muted/80 px-1 py-0.5 font-mono text-[0.65rem] text-foreground/90">{name}</code>
      <span className="mx-1.5 text-border">·</span>
      env default: <span className="font-medium text-foreground/85">{shown}</span>
    </p>
  );
}

function OverrideHint({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span className="ml-2 inline-flex items-center rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[0.65rem] font-medium text-amber-950 dark:text-amber-100">
      Prefs override
    </span>
  );
}

function SegmentedTri({
  value,
  onChange,
  "aria-label": ariaLabel,
}: {
  value: TriMode;
  onChange: (v: TriMode) => void;
  "aria-label": string;
}) {
  const options: { value: TriMode; label: string }[] = [
    { value: "off", label: "Off" },
    { value: "on", label: "On" },
    { value: "auto", label: "Auto" },
  ];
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

type SectionKey = TelemetryPrefKey;

const SECTION_SAMPLER: SectionKey[] = ["sampleIntervalMs", "lmPollIntervalMs", "lmsPsCacheMs"];
const SECTION_STORAGE: SectionKey[] = ["metricsJsonMaxChars", "retentionDays"];
const SECTION_CACHE_LOG: SectionKey[] = ["cacheLogIngest"];
const SECTION_POWER: SectionKey[] = ["lmDashPowermetrics", "lmDashPowermetricsIntervalMs", "lmDashPowermetricsFan"];
const SECTION_MACMON: SectionKey[] = [
  "lmDashMacmon",
  "lmDashMacmonIntervalMs",
  "lmDashMacmonSampleMs",
  "lmDashMacmonPipeSamples",
  "lmDashMacmonUrl",
];

type TelemetryPostBody = Record<string, unknown> & {
  clearTelemetryKeys?: TelemetryPrefKey[];
};

function buildSectionPayload(
  keys: SectionKey[],
  tel: TelemetryDraft,
  cfg: TelemetryFormConfig
): TelemetryPostBody | null {
  const body: TelemetryPostBody = {};
  const clears: TelemetryPrefKey[] = [];
  for (const k of keys) {
    const overridden = cfg.telemetryPrefKeys.includes(k);
    const sameAsEnv = matchesEnv(k, tel, cfg.telemetryEnvDefaults);
    if (sameAsEnv && overridden) clears.push(k);
    else if (!sameAsEnv) {
      if (k === "lmDashMacmonUrl") {
        const t = normUrl(tel.lmDashMacmonUrl);
        body.lmDashMacmonUrl = t.length ? t : null;
      } else {
        (body as Record<string, unknown>)[k] = tel[k];
      }
    }
  }
  if (clears.length) body.clearTelemetryKeys = clears;
  const hasSet = Object.keys(body).some((x) => x !== "clearTelemetryKeys");
  if (!hasSet && !clears.length) return null;
  return body;
}

export function TelemetrySettingsPanel({
  cfg,
  onUpdated,
  setNote,
  reportError,
}: {
  cfg: TelemetryFormConfig;
  onUpdated: () => Promise<void>;
  setNote: (s: string | null) => void;
  reportError: (msg: string, opts?: { title?: string }) => void;
}) {
  const [tel, setTel] = useState<TelemetryDraft>(() => draftFromCfg(cfg));

  useEffect(() => {
    setTel(draftFromCfg(cfg));
  }, [cfg]);

  const applySection = async (keys: SectionKey[], label: string) => {
    const payload = buildSectionPayload(keys, tel, cfg);
    if (!payload) {
      setNote(`No changes to save for ${label} (already matches environment or effective values).`);
      return;
    }
    setNote(null);
    try {
      await apiFetch("/api/settings/telemetry", { method: "POST", json: payload });
      setNote(`Saved ${label}.`);
      await onUpdated();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Telemetry settings" });
    }
  };

  const resetAll = async () => {
    setNote(null);
    try {
      await apiFetch("/api/settings/telemetry", { method: "POST", json: { resetToEnvironment: true } });
      setNote("Cleared all telemetry preference overrides (environment only).");
      await onUpdated();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Telemetry settings" });
    }
  };

  const pref = (k: TelemetryPrefKey) => cfg.telemetryPrefKeys.includes(k);

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
        <CardHeader className="border-b border-border/35 bg-transparent pb-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Sampler &amp; LM polling</h2>
          <CardDescription className="text-xs leading-relaxed sm:text-sm">
            How often metrics are written and how often LM Studio REST is probed. LM poll interval cannot be shorter than
            the sample interval.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 p-5 pt-6 sm:p-6">
          <TelemetryField
            label={
              <>
                Sample interval (ms)
                <OverrideHint active={pref("sampleIntervalMs")} />
              </>
            }
            helpContent={help.telemetryFieldSampleInterval}
            helpLabel="About sample interval"
            hint="Main sampler tick. Changes apply without restarting the server process."
          >
            <EnvLine name="SAMPLE_INTERVAL_MS" def={cfg.telemetryEnvDefaults.sampleIntervalMs} />
            <input
              type="number"
              min={500}
              max={60_000}
              step={100}
              className={inputClass}
              value={tel.sampleIntervalMs}
              onChange={(e) => setTel((t) => ({ ...t, sampleIntervalMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                LM poll interval (ms)
                <OverrideHint active={pref("lmPollIntervalMs")} />
              </>
            }
            helpContent={help.telemetryFieldLmPoll}
            helpLabel="About LM poll interval"
            hint="How often the sampler runs `lms ps` (loaded models). `GET /api/v0/models` for the catalog blob runs at most once per 5 minutes when LM HTTP last succeeded. If `LM_POLL_INTERVAL_MS` is unset, `lms ps` uses at least max(sample interval, 30s)."
          >
            <EnvLine name="LM_POLL_INTERVAL_MS" def={cfg.telemetryEnvDefaults.lmPollIntervalMs} />
            <input
              type="number"
              min={500}
              max={600_000}
              step={500}
              className={inputClass}
              value={tel.lmPollIntervalMs}
              onChange={(e) => setTel((t) => ({ ...t, lmPollIntervalMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                <code className="font-mono text-[0.8rem]">lms ps</code> cache TTL (ms)
                <OverrideHint active={pref("lmsPsCacheMs")} />
              </>
            }
            helpContent={help.telemetryFieldLmsPsCache}
            helpLabel="About lms ps cache"
            hint="How long to reuse parsed loaded-model JSON between sampler ticks."
          >
            <EnvLine name="LMS_PS_CACHE_MS" def={cfg.telemetryEnvDefaults.lmsPsCacheMs} />
            <input
              type="number"
              min={0}
              max={120_000}
              step={100}
              className={inputClass}
              value={tel.lmsPsCacheMs}
              onChange={(e) => setTel((t) => ({ ...t, lmsPsCacheMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Button type="button" className="font-semibold" onClick={() => void applySection(SECTION_SAMPLER, "sampler & LM polling")}>
            Save sampler &amp; LM polling
          </Button>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
        <CardHeader className="border-b border-border/35 bg-transparent pb-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Metrics storage</h2>
          <CardDescription className="text-xs leading-relaxed sm:text-sm">
            SQLite row size guard and how long raw samples are kept.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 p-5 pt-6 sm:p-6">
          <TelemetryField
            label={
              <>
                Metrics JSON max size (chars)
                <OverrideHint active={pref("metricsJsonMaxChars")} />
              </>
            }
            helpContent={help.telemetryFieldMetricsJsonMax}
            helpLabel="About metrics JSON size cap"
            hint="Truncates embedded hardware JSON in each sample row when larger than this cap."
          >
            <EnvLine name="METRICS_JSON_MAX_CHARS" def={cfg.telemetryEnvDefaults.metricsJsonMaxChars} />
            <input
              type="number"
              min={2048}
              max={2_000_000}
              step={1024}
              className={inputClass}
              value={tel.metricsJsonMaxChars}
              onChange={(e) => setTel((t) => ({ ...t, metricsJsonMaxChars: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                Retention (days)
                <OverrideHint active={pref("retentionDays")} />
              </>
            }
            helpContent={help.telemetryFieldRetention}
            helpLabel="About metrics retention"
            hint="Older metric samples may be pruned on a best-effort basis."
          >
            <EnvLine name="METRICS_RETENTION_DAYS" def={cfg.telemetryEnvDefaults.retentionDays} />
            <input
              type="number"
              min={1}
              max={3650}
              step={1}
              className={inputClass}
              value={tel.retentionDays}
              onChange={(e) => setTel((t) => ({ ...t, retentionDays: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Button type="button" className="font-semibold" onClick={() => void applySection(SECTION_STORAGE, "metrics storage")}>
            Save metrics storage
          </Button>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
        <CardHeader className="border-b border-border/35 bg-transparent pb-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">Prompt cache (LM logs)</h2>
          <CardDescription className="text-xs leading-relaxed sm:text-sm">
            When enabled, runs two background streams:{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">lms log stream --source server --json</code>{" "}
            (prompt-cache lines into <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">cache_log_events</code>) and{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">lms log stream --source model --json --stats</code>{" "}
            (<code className="rounded bg-muted px-1 font-mono text-[0.7rem]">llm.prediction.output</code> stats into{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">completion_observations</code> with{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">ingest_channel=lms_log</code> — LM UI, LM Link, direct HTTP).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 p-5 pt-6 sm:p-6">
          <TelemetryField
            label={
              <>
                Ingest prompt-cache log lines
                <OverrideHint active={pref("cacheLogIngest")} />
              </>
            }
            helpContent={help.telemetryFieldCacheLogIngest}
            helpLabel="About cache log ingest"
            hint="Turn off if the `lms` subprocess causes issues on this host. Changes apply immediately (stream is restarted)."
          >
            <EnvLine name="LM_DASH_CACHE_LOG_INGEST" def={cfg.telemetryEnvDefaults.cacheLogIngest ? "true" : "false"} />
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/50 bg-muted/10 p-3 hover:bg-muted/20">
              <input
                type="checkbox"
                checked={tel.cacheLogIngest}
                onChange={(e) => setTel((t) => ({ ...t, cacheLogIngest: e.target.checked }))}
                className="h-4 w-4 rounded border-border"
              />
              <span className="text-sm font-medium text-foreground">Enable background cache log ingest</span>
            </label>
          </TelemetryField>
          <Button type="button" className="font-semibold" onClick={() => void applySection(SECTION_CACHE_LOG, "prompt cache log ingest")}>
            Save prompt cache ingest
          </Button>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
        <CardHeader className="border-b border-border/35 bg-transparent pb-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">powermetrics (macOS)</h2>
          <CardDescription className="text-xs leading-relaxed sm:text-sm">
            Optional root helper for package power and SMC fan sampling. Binary path stays on{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">LM_DASH_POWERMETRICS_PATH</code> only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 p-5 pt-6 sm:p-6">
          <TelemetryField
            label={
              <>
                powermetrics mode
                <OverrideHint active={pref("lmDashPowermetrics")} />
              </>
            }
            helpContent={help.telemetryFieldPowermetrics}
            helpLabel="About powermetrics mode"
          >
            <EnvLine name="LM_DASH_POWERMETRICS" def={cfg.telemetryEnvDefaults.lmDashPowermetrics} />
            <SegmentedTri
              aria-label="powermetrics mode"
              value={tel.lmDashPowermetrics}
              onChange={(v) => setTel((t) => ({ ...t, lmDashPowermetrics: v }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                powermetrics interval (ms)
                <OverrideHint active={pref("lmDashPowermetricsIntervalMs")} />
              </>
            }
            helpContent={help.telemetryFieldPowermetricsInterval}
            helpLabel="About powermetrics interval"
          >
            <EnvLine name="LM_DASH_POWERMETRICS_INTERVAL_MS" def={cfg.telemetryEnvDefaults.lmDashPowermetricsIntervalMs} />
            <input
              type="number"
              min={5000}
              max={300_000}
              step={500}
              className={inputClass}
              value={tel.lmDashPowermetricsIntervalMs}
              onChange={(e) => setTel((t) => ({ ...t, lmDashPowermetricsIntervalMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                powermetrics fan (SMC) sample
                <OverrideHint active={pref("lmDashPowermetricsFan")} />
              </>
            }
            helpContent={help.telemetryFieldPowermetricsFan}
            helpLabel="About powermetrics fan sample"
            hint="Legacy powermetrics SMC pass; prefer iSMC below on current macOS."
          >
            <EnvLine name="LM_DASH_POWERMETRICS_FAN" def={cfg.telemetryEnvDefaults.lmDashPowermetricsFan} />
            <SegmentedTri
              aria-label="powermetrics fan mode"
              value={tel.lmDashPowermetricsFan}
              onChange={(v) => setTel((t) => ({ ...t, lmDashPowermetricsFan: v }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label="iSMC fan RPM (.env only)"
            helpContent={help.telemetryFieldIsmcEnv}
            helpLabel="About iSMC fan sampling"
            hint="Install ismc (brew install ismc). Not stored in server-prefs — edit .env and restart."
          >
            <EnvLine name="LM_DASH_ISMC" def={cfg.telemetryEnvDefaults.lmDashIsmc} />
            <EnvLine name="LM_DASH_ISMC_INTERVAL_MS" def={cfg.telemetryEnvDefaults.lmDashIsmcIntervalMs} />
            <EnvLine name="LM_DASH_ISMC_PATH" def={cfg.telemetryEnvDefaults.lmDashIsmcPath} />
          </TelemetryField>
          <Button type="button" className="font-semibold" onClick={() => void applySection(SECTION_POWER, "powermetrics")}>
            Save powermetrics
          </Button>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-border/45 bg-card/25 shadow-none">
        <CardHeader className="border-b border-border/35 bg-transparent pb-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">macmon (Apple Silicon)</h2>
          <CardDescription className="text-xs leading-relaxed sm:text-sm">
            Sudo-less IOReport power and GPU load from the{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">macmon</code> CLI. Binary path stays on{" "}
            <code className="rounded bg-muted px-1 font-mono text-[0.7rem]">LM_DASH_MACMON_PATH</code> only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 p-5 pt-6 sm:p-6">
          <TelemetryField
            label={
              <>
                macmon mode
                <OverrideHint active={pref("lmDashMacmon")} />
              </>
            }
            helpContent={help.telemetryFieldMacmon}
            helpLabel="About macmon mode"
          >
            <EnvLine name="LM_DASH_MACMON" def={cfg.telemetryEnvDefaults.lmDashMacmon} />
            <SegmentedTri
              aria-label="macmon mode"
              value={tel.lmDashMacmon}
              onChange={(v) => setTel((t) => ({ ...t, lmDashMacmon: v }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                macmon poll interval (ms)
                <OverrideHint active={pref("lmDashMacmonIntervalMs")} />
              </>
            }
            helpContent={help.telemetryFieldMacmonInterval}
            helpLabel="About macmon poll interval"
          >
            <EnvLine name="LM_DASH_MACMON_INTERVAL_MS" def={cfg.telemetryEnvDefaults.lmDashMacmonIntervalMs} />
            <input
              type="number"
              min={2000}
              max={120_000}
              step={100}
              className={inputClass}
              value={tel.lmDashMacmonIntervalMs}
              onChange={(e) => setTel((t) => ({ ...t, lmDashMacmonIntervalMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                macmon pipe sample window (ms)
                <OverrideHint active={pref("lmDashMacmonSampleMs")} />
              </>
            }
            helpContent={help.telemetryFieldMacmonSample}
            helpLabel="About macmon pipe sample window"
          >
            <EnvLine name="LM_DASH_MACMON_SAMPLE_MS" def={cfg.telemetryEnvDefaults.lmDashMacmonSampleMs} />
            <input
              type="number"
              min={200}
              max={5000}
              step={50}
              className={inputClass}
              value={tel.lmDashMacmonSampleMs}
              onChange={(e) => setTel((t) => ({ ...t, lmDashMacmonSampleMs: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                macmon pipe lines (samples)
                <OverrideHint active={pref("lmDashMacmonPipeSamples")} />
              </>
            }
            helpContent={help.telemetryFieldMacmonPipeSamples}
            helpLabel="About macmon pipe samples"
          >
            <EnvLine name="LM_DASH_MACMON_PIPE_SAMPLES" def={cfg.telemetryEnvDefaults.lmDashMacmonPipeSamples} />
            <input
              type="number"
              min={1}
              max={12}
              step={1}
              className={inputClass}
              value={tel.lmDashMacmonPipeSamples}
              onChange={(e) => setTel((t) => ({ ...t, lmDashMacmonPipeSamples: Number(e.target.value) }))}
            />
          </TelemetryField>
          <Separator />
          <TelemetryField
            label={
              <>
                macmon HTTP URL (optional)
                <OverrideHint active={pref("lmDashMacmonUrl")} />
              </>
            }
            helpContent={help.telemetryFieldMacmonUrl}
            helpLabel="About macmon HTTP URL"
            hint="Leave empty to use the CLI only. Must be a valid URL when set."
          >
            <EnvLine name="LM_DASH_MACMON_URL" def={cfg.telemetryEnvDefaults.lmDashMacmonUrl} />
            <input
              type="url"
              placeholder="https://…"
              className={cn(inputClass, "max-w-full")}
              value={tel.lmDashMacmonUrl}
              onChange={(e) => setTel((t) => ({ ...t, lmDashMacmonUrl: e.target.value }))}
            />
          </TelemetryField>
          <Button type="button" className="font-semibold" onClick={() => void applySection(SECTION_MACMON, "macmon")}>
            Save macmon
          </Button>
        </CardContent>
      </Card>

      <Card className="border-dashed border-border/80 bg-muted/10">
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">
              <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                Reset all telemetry prefs
                <PanelHelp content={help.telemetryFieldResetAll} label="About clearing telemetry preferences" />
              </span>
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Removes every telemetry key from <code className="font-mono text-[0.65rem]">server-prefs.json</code> so only
              environment variables apply.
            </p>
          </div>
          <Button type="button" variant="secondary" className="shrink-0 font-semibold" onClick={() => void resetAll()}>
            Use environment only
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
