import type { PanelHelpContent } from "../components/PanelHelp";

export const help: Record<string, PanelHelpContent> = {
  overviewRuntime: {
    purpose:
      "Shows whether LM Studio’s REST API responded at the last sampler tick, plus bind address and proxy mode.",
    dataSource: "Latest row in SQLite `metric_samples` (`lm_api_ok`) and fields from `GET /api/overview/dashboard`.",
    underTheHood: [
      "Each interval the sampler calls LM Studio at `{LM_BASE_URL}/api/v0/models`.",
      "Reachability is a snapshot, not a continuous monitor.",
    ],
    caveats: "If the sampler is slow or stopped, this pill can lag real LM Studio state.",
  },
  overviewThroughput: {
    purpose: "Prompt and completion token volume and average throughput for recent windows.",
    dataSource: "SQLite `completion_observations` via dashboard API.",
    underTheHood: [
      "Recorded when traffic uses the dashboard HTTP proxy or built-in chat test.",
      "`GET /api/overview/dashboard` aggregates 1h and 24h.",
    ],
  },
  overviewPower: {
    purpose: "Latest system, CPU, and GPU power estimates when the OS exposes them.",
    dataSource: "`metric_samples` rows from the sampler (Node: systeminformation).",
    underTheHood: [
      "GPU power from `si.graphics()` primary controller when available.",
      "System power may use battery rate on laptops; often null on desktops.",
    ],
    caveats: "Never inferred from utilization alone; null means unavailable.",
  },
  overviewLive: {
    purpose: "Live completion activity seen through the dashboard proxy, privacy-filtered.",
    dataSource: "In-memory ring buffer fed by `noteSseDataLine` in the proxy stream parser.",
    underTheHood: [
      "HTTP proxy parses SSE `data:` lines on chat/completions paths.",
      "`GET /api/live/activity` returns the latest snapshot.",
    ],
    caveats: "Respects live preview mode from Settings (metadata / redacted / full).",
  },
  overviewPsRaw: {
    purpose: "Raw JSON from LM Studio for loaded models (advanced troubleshooting).",
    dataSource: "`lms ps --json` via dashboard `GET /api/lms/ps` when you open this section.",
    underTheHood: ["`lms ps --json`"],
    caveats: "Shape depends on LM Studio version; collapse when not needed.",
  },
  activityFilters: {
    purpose: "Narrow analytics to a time range, models, proxy path, or endpoint prefix.",
    dataSource: "Query params on `GET /api/analytics/*`.",
    underTheHood: [
      "SQL aggregations over `completion_observations` and `events`.",
    ],
  },
  hardwareCharts: {
    purpose: "Host telemetry over time, optionally filtered to intervals where a model was loaded.",
    dataSource: "`metric_samples` (+ `active_models_json` from parsed `lms ps --json`).",
    underTheHood: [
      "Sampler runs `lms ps --json` each tick; hardware from Node: systeminformation.",
      "`GET /api/metrics/hardware` with optional `modelKey` filter.",
    ],
  },
  hardwareCpu: {
    purpose: "CPU utilization aggregated into time buckets for the selected window.",
    dataSource: "`GET /api/metrics/hardware` → AVG(cpu_*) over `metric_samples`.",
    underTheHood: ["Node: systeminformation host load metrics."],
  },
  hardwareGpu: {
    purpose: "GPU utilization and fan telemetry from the primary graphics controller.",
    dataSource: "`metric_samples.gpu_util`, `gpu_fan_rpm` (+ unit in latest row).",
    underTheHood: ["Node: systeminformation `graphics()`."],
    caveats: "Fan may be RPM or relative; Apple Silicon often omits fan.",
  },
  hardwareMem: {
    purpose: "Physical memory used by the host during each bucket.",
    dataSource: "AVG(`mem_used_bytes`) from `metric_samples`.",
    underTheHood: ["Node: systeminformation memory stats."],
  },
  hardwareNet: {
    purpose: "Estimated network throughput at sample time.",
    dataSource: "AVG(`net_rx_bps`, `net_tx_bps`) from `metric_samples`.",
    underTheHood: ["Node: systeminformation network interfaces."],
  },
  hardwareDisk: {
    purpose: "Free space on the sampled disk mount.",
    dataSource: "AVG(`disk_free_bytes`) from `metric_samples`.",
    underTheHood: ["Sampler records path from systeminformation."],
  },
  hardwarePower: {
    purpose: "System, CPU package, and GPU power when the OS/driver exposes watt estimates.",
    dataSource: "AVG(`power_*_watts`) from `metric_samples`.",
    underTheHood: [
      "GPU watts from systeminformation graphics controller when present.",
      "System watts may come from battery power on laptops.",
    ],
    caveats: "Often partially null; never derived from CPU/GPU percent alone.",
  },
  activitySummary: {
    purpose: "Headline completion counts, tokens, TPS, and error signals for the filter window.",
    dataSource: "`GET /api/analytics/summary`.",
    underTheHood: ["SQLite `completion_observations` + `events` counts."],
  },
  activityThroughput: {
    purpose: "Bucketed prompt/completion tokens and TPS for charting.",
    dataSource: "`GET /api/analytics/timeseries`.",
    underTheHood: ["Bucket size scales with span and `maxPoints`."],
  },
  activityModelsTable: {
    purpose: "Per-model workload in the window (requests, tokens, average TPS).",
    dataSource: "`GET /api/analytics/models`.",
    underTheHood: ["Grouped SQL on `completion_observations`."],
  },
  activityCalendar: {
    purpose: "Heatmap-style distribution of completions by hour-of-day and weekday.",
    dataSource: "`GET /api/analytics/calendar`.",
    underTheHood: ["SQLite `strftime` on completion timestamps."],
  },
  activityLeaderboards: {
    purpose: "Top models by completion tokens and by average TPS (min sample threshold).",
    dataSource: "`GET /api/analytics/leaderboards`.",
    underTheHood: ["Two ranked queries over `completion_observations`."],
  },
  infoAbout: {
    purpose: "What this dashboard is for and how it relates to LM Studio.",
    dataSource: "Static copy; build metadata from `GET /api/meta`.",
    underTheHood: ["Read-only documentation page in the client bundle."],
  },
  infoSecurity: {
    purpose: "High-level security posture for self-hosted use.",
    dataSource: "Static guidance aligned with server env flags.",
    underTheHood: ["`API_KEY`, `REQUIRE_API_KEY_FOR_READS`, `HOST`, proxy settings."],
  },
  infoRetention: {
    purpose: "Where telemetry is stored and how long it is kept.",
    dataSource: "SQLite path from `DB_PATH`; retention from `METRICS_RETENTION_DAYS`.",
    underTheHood: ["Sampler + proxy writers call `insertMetricSample` / `insertCompletion`."],
  },
  infoMeta: {
    purpose: "Process and package versions for support and debugging.",
    dataSource: "`GET /api/meta` reads `server/package.json` and `process.version`.",
    underTheHood: ["Fastify route in `server/src/routes/api.ts`."],
  },
  modelsInventory: {
    purpose: "Disk inventory and VRAM/runtime state from LM Studio CLI.",
    dataSource: "`GET /api/lms/ls` and `GET /api/lms/ps`.",
    underTheHood: ["`lms ls --json`", "`lms ps --json`"],
  },
  modelsLoad: {
    purpose: "Load a model into LM Studio with optional GPU, context, parallel, TTL, identifier.",
    dataSource: "Mutations require `X-API-Key` when configured.",
    underTheHood: ["`lms load …` (flags built server-side from JSON body)."],
  },
  modelsRemove: {
    purpose: "Remove a downloaded model directory or file from the LM Studio models folder.",
    dataSource: "`POST /api/models/remove-download` with strict path allowlisting.",
    underTheHood: [
      "Server resolves `LMSTUDIO_MODELS_ROOT` (or default `~/.lmstudio/models`).",
      "`fs.realpathSync` must prove the target is under that root.",
    ],
    caveats: "Permanent delete; unload models first when unsure.",
  },
  downloadsStream: {
    purpose: "Stream download progress from the LM Studio CLI.",
    dataSource: "SSE `GET /api/downloads/stream` (auth required).",
    underTheHood: ["`lms get --yes` with optional `--mlx` / `--gguf`."],
  },
  logsStream: {
    purpose: "Stream LM Studio logs for debugging.",
    dataSource: "SSE `GET /api/lms/logs/stream`.",
    underTheHood: ["`lms log stream` with optional `--source`, `--filter`, `--json`."],
    caveats: "May include prompts; protect with API key and LAN settings.",
  },
  settingsNetwork: {
    purpose: "Control whether the dashboard binds to LAN addresses.",
    dataSource: "`POST /api/settings/network` → `server-prefs.json`.",
    underTheHood: ["Process must be restarted when bind address changes."],
  },
  settingsApiKey: {
    purpose: "Browser-stored key sent as X-API-Key on each API request.",
    dataSource: "localStorage in this origin; server validates against `API_KEY`.",
    underTheHood: ["Never logged by the dashboard client bundle intentionally."],
  },
  settingsInterface: {
    purpose: "Tighten or loosen UI spacing and set defaults for Activity without touching the server.",
    dataSource: "Browser-only `localStorage` key `lm-dash-ui-v1` (density, default hours, filter presets).",
    underTheHood: [
      "Density toggles CSS variables on `<html>` for padding and gaps.",
      "Activity reads the saved default hour window when the page first loads.",
    ],
    caveats: "Clear site data removes these preferences.",
  },
  settingsLivePreview: {
    purpose: "How much live completion detail is retained for the Overview strip.",
    dataSource: "`POST /api/settings/live-preview` → `server-prefs.json`; enforced in HTTP proxy.",
    underTheHood: ["Modes: metadata, redacted snippets, opt-in full stream buffer."],
  },
  settingsModelDefaults: {
    purpose: "Default `lms load` flags and recent model keys stored server-side.",
    dataSource: "`POST /api/settings/model-defaults` → `server-prefs.json`.",
    underTheHood: ["Merged into load forms on the Models page."],
  },
  settingsProxyDoc: {
    purpose: "How LAN access, LM base URL, and the optional accounting proxy relate.",
    dataSource: "Static guidance; live values from `GET /api/config`.",
    underTheHood: [
      "`LM_BASE_URL` is where the dashboard calls LM Studio REST.",
      "`PROXY_ENABLED` + `PROXY_PORT` expose a forward proxy that records completions.",
    ],
  },
  bottomBar: {
    purpose:
      "Sample age, bind address, LM base URL (truncated), LM reachability pill, optional LMS status drawer, proxy, sampler interval, read-lock hint, and Logs link.",
    dataSource: "`GET /api/health` (includes `lmApiOk` from the latest metric row) and `GET /api/config`.",
    underTheHood: [
      "Opening **LMS** runs `GET /api/lms/server/status` once (same auth rules as other reads).",
    ],
  },
};
