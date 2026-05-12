import type { PanelHelpContent } from "../components/PanelHelp";

export const help: Record<string, PanelHelpContent> = {
  overviewRuntime: {
    purpose:
      "Shows whether LM Studio’s REST API responded at the last sampler tick, plus bind address and proxy mode.",
    dataSource: "Latest row in SQLite `metric_samples` (`lm_api_ok`) and fields from `GET /api/overview/dashboard`.",
    underTheHood: [
      "On the LM poll cadence (defaults to at least 15s when `LM_POLL_INTERVAL_MS` is unset, independent of the faster hardware sample tick), the sampler calls `lms ps` and LM Studio at `{LM_BASE_URL}/api/v0/models`.",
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
  overviewPulse: {
    purpose: "Single-glance counters for traffic, speed, errors, and live proxy buffer depth.",
    dataSource: "`GET /api/overview/dashboard` plus `GET /api/live/activity` for stream rows.",
    underTheHood: [
      "TPS averages are arithmetic mean over observations in the window (not weighted by tokens).",
      "Live rows = current proxy SSE ring buffer depth (server-capped).",
      "Error count = rows returned for the digest (up to 12), not a full 24h total.",
    ],
  },
  overviewPower: {
    purpose: "Latest system, CPU, and GPU power estimates when the OS or sidecar exposes them.",
    dataSource:
      "`metric_samples` from the sampler (Apple Silicon: [`macmon`](https://github.com/vladkens/macmon) IOReport energy model, optional root `powermetrics`, laptop battery discharge rate).",
    underTheHood: [
      "GPU / CPU / package watts on Apple Silicon come primarily from macmon (`cpu_power`, `gpu_power`, `sys_power` / `all_power`) — the same sudo-less path tools like Stats (mac-stats.com) use.",
      "On macOS laptops, “system” from battery uses discharge only (negative rate); charging is omitted so it is not misread as drain.",
      "Root `powermetrics` can still supplement fields when macmon is off or returns null.",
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
  overviewTopModels: {
    purpose: "Which models drove the most completion-token volume through the proxy in the last 24 hours.",
    dataSource: "SQLite `completion_observations` grouped by `model`, top 5 by completion tokens.",
    underTheHood: [
      "Avg out / run = completion tokens ÷ run count for that model.",
      "Share % uses total 24h completion tokens from the dashboard aggregate (all models), not only the top five rows.",
    ],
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
      "Sampler runs `lms ps --json` each tick; Apple Silicon adds optional `macmon` (sudo-less, same IOReport/SMC class as menu apps like Stats from mac-stats.com) and optional root `powermetrics`.",
      "`GET /api/metrics/hardware` with optional `modelKey` filter.",
    ],
  },
  hardwareCpu: {
    purpose: "CPU utilization aggregated into time buckets for the selected window.",
    dataSource: "`GET /api/metrics/hardware` → AVG(cpu_*) over `metric_samples`.",
    underTheHood: ["Node: systeminformation host load metrics."],
  },
  hardwareGpu: {
    purpose: "GPU utilization, fan raw value, and related power when the sampler can read them.",
    dataSource: "`metric_samples.gpu_util`, `gpu_fan_speed` with `gpu_fan_unit` (rpm, percent, or ambiguous).",
    underTheHood: [
      "Apple Silicon: [`macmon`](https://github.com/vladkens/macmon) exposes `gpu_usage` as `(avg_gpu_mhz, load_vs_max)` and chip power — same IOReport energy path as Stats-style apps (sudo-less). The sampler runs several `macmon pipe` lines per poll and averages for stability.",
      "Optional root `powermetrics` (`LM_DASH_POWERMETRICS`) adds package power / GPU idle util; with `LM_DASH_POWERMETRICS_FAN` (default auto) a second SMC sample can fill **fan RPM** (macmon JSON does not include fans).",
      "When present, `systeminformation` `graphics.controllers` may still supply utilization or fan for some GPUs.",
    ],
    caveats:
      "Fan RPM usually needs root `powermetrics -s smc` or a driver-reported `si.graphics` fan; install `macmon` (`brew install macmon`) for GPU load and chip power on Apple Silicon.",
  },
  hardwareMem: {
    purpose: "Physical memory used by the host during each bucket.",
    dataSource: "AVG(`mem_used_bytes`) from `metric_samples`.",
    underTheHood: ["Node: systeminformation memory stats."],
  },
  hardwareNet: {
    purpose: "Estimated network throughput on physical-style interfaces (loopback/tunnels/bridges excluded).",
    dataSource: "AVG(`net_rx_bps`, `net_tx_bps`) from `metric_samples`.",
    underTheHood: [
      "Node: systeminformation network interfaces; sampler sums only non-virtual iface names (e.g. skips utun, awdl, docker bridges).",
    ],
  },
  hardwareDisk: {
    purpose: "Free space on the sampled disk mount.",
    dataSource:
      "AVG(`disk_free_bytes`), AVG(`disk_total_bytes`) from `metric_samples` (total is volume capacity for the same mount).",
    underTheHood: [
      "Sampler path: `DISK_CHECK_PATH`, or on macOS `/System/Volumes/Data` when present, else `/`.",
      "Capacity comes from systeminformation `fsSize().size` for that mount; the chart Y-axis is 0 to that capacity (like memory vs installed RAM).",
    ],
  },
  hardwarePower: {
    purpose: "System, CPU package, and GPU power when the OS/driver or sidecar exposes watt estimates.",
    dataSource: "AVG(`power_*_watts`) from `metric_samples`.",
    underTheHood: [
      "Apple Silicon: primary source is [`macmon`](https://github.com/vladkens/macmon) (`cpu_power`, `gpu_power`, `sys_power` / `all_power`) — sudo-less IOReport, same class as Stats (mac-stats.com). Optional root `powermetrics` fills gaps when macmon is disabled.",
      "When macmon reports `sys_power` as 0 (SMC PSTR missing) but `all_power` is non-zero, the sampler stores `all_power` as `power_system_watts`.",
      "On macOS laptops, system watts can still fall back to battery discharge rate when package power is missing.",
    ],
    caveats: "Often partially null; never derived from CPU/GPU percent alone.",
  },
  hardwareDieTemp: {
    purpose: "Average CPU and GPU die temperature when Apple Silicon exposes them.",
    dataSource: "AVG(`hw_cpu_temp_c`, `hw_gpu_temp_c`) from `metric_samples`.",
    underTheHood: [
      "Populated from [`macmon`](https://github.com/vladkens/macmon) JSON (`temp.cpu_temp_avg`, `temp.gpu_temp_avg`) — same sudo-less SMC/HID path Stats-style apps use.",
    ],
    caveats: "Sensor availability varies by chip and macOS version; null buckets are normal on Intel or without macmon.",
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
  infoSnapshot: {
    purpose: "Live bind address, LM base URL, proxy toggle, and retention window from the running server (no secrets).",
    dataSource: "`GET /api/config` (same payload as Settings; API key presence is boolean only).",
    underTheHood: ["Requires read auth when `REQUIRE_API_KEY_FOR_READS` or browser key is used."],
  },
  infoLocalUrl: {
    purpose: "A stable URL on this machine plus LAN IPv4 URLs discovered from the host network interfaces.",
    dataSource:
      "`GET /api/config`: `dashboardLocalUrl` (bind-aware, often 127.0.0.1), `dashboardLanIpv4`, `dashboardLanUrls`.",
    underTheHood: [
      "When bind is `0.0.0.0` or `::`, loopback URL uses `127.0.0.1` for same-machine use.",
      "LAN list uses `os.networkInterfaces()` non-internal IPv4 (e.g. 192.168.x.x).",
    ],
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
    purpose:
      "Theme, text scale, motion, UI density, status-bar metrics density, and Activity defaults for this browser.",
    dataSource:
      "Theme: `lm-dash-theme-pref` + optional `POST /api/settings/appearance` with API key. Other fields: `localStorage` key `lm-dash-ui-v1` (`shellStripMode`, `uiScale`, `reduceMotion`, `density`, `activityDefaultHours`, filter presets).",
    underTheHood: [
      "Density toggles CSS variables on `<html>` for padding and gaps.",
      "Activity reads the saved default hour window when the page first loads.",
      "Theme applies via `html[data-theme]`; `data-ui-scale` and `data-reduce-motion` tune presentation.",
      "`shellStripMode` hidden stops `/api/overview/dashboard` polling; compact trims extra chips in the footer status bar.",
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
  settingsLmConnectivity: {
    purpose:
      "Toggle the LM Studio HTTP proxy and set the LM Studio API Bearer token from the UI (stored in server preferences, layered on environment defaults).",
    dataSource: "`POST /api/settings/proxy` and `POST /api/settings/lm-api-token`; preferences live in `server-prefs.json`. The API never returns the raw token.",
    underTheHood: [
      "Effective values merge `runtime` prefs with `PROXY_*` and `LM_API_TOKEN` environment variables.",
      "Saving proxy settings restarts the proxy listener in the Node process.",
      "`dashboardLanUrls` / `proxyLanUrls` list non-loopback IPv4s from `os.networkInterfaces()` for other devices on the LAN.",
    ],
  },
  settingsTelemetry: {
    purpose:
      "Adjust sampler cadence, LM Studio polling, metrics retention, and optional macOS hardware collectors without editing `.env` on every machine.",
    dataSource: "`GET /api/config` exposes effective values plus `telemetryEnvDefaults` and `telemetryPrefKeys`; `POST /api/settings/telemetry` updates `server-prefs.json`.",
    underTheHood: [
      "Each knob maps to an environment variable (for example `SAMPLE_INTERVAL_MS`, `LM_DASH_MACMON_INTERVAL_MS`); prefs override env for that process.",
      "Sample interval changes reschedule the sampler timer without restarting Node.",
      "Binary paths (`LM_DASH_MACMON_PATH`, `LM_DASH_POWERMETRICS_PATH`) remain env-only for security.",
    ],
    caveats: "`lmPollIntervalMs` must stay greater than or equal to the effective sample interval.",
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
      "Throughput (1h/24h mean tok/s), optional hardware line from latest sampler, loaded-model shortcut, proxy, sampler interval, read-lock hint, and LMS on-demand status. On narrow viewports the leading block also shows sample age, bind, LM URL, and reachability.",
    dataSource:
      "`GET /api/overview/dashboard` for hardware, loads, and tok/s; `GET /api/health` + `GET /api/config` for bind, LM reachability, proxy, sampler, and API lock.",
    underTheHood: [
      "Opening **LMS** runs `GET /api/lms/server/status` once (same auth rules as other reads).",
    ],
  },
};
