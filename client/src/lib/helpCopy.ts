import type { PanelHelpContent } from "../components/PanelHelp";

export const help: Record<string, PanelHelpContent> = {
  overviewRuntime: {
    purpose:
      "LM REST reachability at the last sampler tick, plus bind and proxy mode.",
    dataSource:
      "Latest `metric_samples.lm_api_ok` and `GET /api/overview/dashboard`.",
    underTheHood: [
      "Sampler runs `lms ps` on `LM_POLL_INTERVAL_MS` (≥30s when unset in env vs sample interval). `GET {LM_BASE_URL}/api/v0/models` for stored catalog JSON runs at most once per 5 minutes when the last LM HTTP check succeeded.",
      "Reachability is a point-in-time check, not continuous monitoring.",
    ],
    caveats:
      "If the sampler is slow or stopped, this pill can lag real LM Studio state.",
  },
  overviewThroughput: {
    purpose:
      "Hourly completion-token totals for the last 24h (same window as the pulse strip).",
    dataSource: "SQLite `completion_observations` via `GET /api/overview/dashboard`.",
    underTheHood: [
      "Rows come from `lms log` diagnostics (`ingest_channel=lms_log`) plus any older SQLite rows still in the DB — not from dashboard HTTP or the current HTTP proxy.",
      "Buckets are one hour wide; values are summed completion tokens per hour.",
    ],
  },
  overviewPulse: {
    purpose:
      "KPI strip: recent runs, 24h volume and speed, model and LM session diversity, plus 24h telemetry errors.",
    dataSource:
      "`GET /api/overview/dashboard` (completion aggregates + `events` count).",
    underTheHood: [
      "TPS is SQLite `AVG(tps)` over rows in the window (null TPS skipped).",
      "Distinct models / threads / LM session ids use the same definitions as Activity analytics (`model`, `conversation_id`, `lm_studio_session_id`).",
      "`errorEvents24h` counts all `http_error` and `lms_error` rows in the last 24h wall window (not filtered by model or path).",
    ],
  },
  overviewPower: {
    purpose:
      "Latest **platform** (IOReport / macmon / optional powermetrics), CPU package, and GPU watt estimates, plus **battery pack** charge/discharge from `ioreg` when available.",
    dataSource:
      "`metric_samples` from the sampler: `power_platform_watts`, `power_cpu_watts`, `power_gpu_watts`, `batt_power_in_w`, `batt_power_out_w`.",
    underTheHood: [
      "GPU / CPU / platform watts on Apple Silicon come primarily from macmon (`cpu_power`, `gpu_power`, `sys_power` / `all_power`) — sudo-less IOReport, same class as Stats-style tools.",
      "`power_platform_watts` is **not** the same physical quantity as pack discharge: the platform line can exceed, match, or sit below `batt_power_out_w` depending on display, storage, radios, and how Apple exposes `sys_power` vs pack current.",
      "Pack in/out uses AppleSmartBattery voltage × instantaneous current from `ioreg` (`batt_power_*_w`).",
      "Root `powermetrics` can still supplement fields when macmon is off or returns null.",
    ],
    caveats: "Never inferred from utilization alone; null means unavailable.",
  },
  overviewLive: {
    purpose:
      "Live completion lines (privacy-filtered). Filled only when something calls `noteSseDataLineFromChunk` (dashboard chat does not wire this today).",
    dataSource:
      "In-memory ring buffer from `GET /api/live/activity`.",
    underTheHood: [
      "When entries exist, they reflect parsed SSE `data:` chunks keyed by model / item id.",
      "`GET /api/live/activity` returns the latest snapshot.",
    ],
    caveats:
      "Respects live preview mode from Settings (metadata / redacted / full). With no feeding path, expect few or no live rows.",
  },
  overviewTopModels: {
    purpose:
      "Which models drove the most completion-token volume in the last 24 hours (all ingest channels in the aggregate).",
    dataSource:
      "SQLite `completion_observations` grouped by `model`, top 5 by completion tokens.",
    underTheHood: [
      "Avg out / run = completion tokens ÷ run count for that model.",
      "Share % uses total 24h completion tokens from the dashboard aggregate (all models), not only the top five rows.",
    ],
  },
  overviewPsRaw: {
    purpose:
      "Raw JSON from LM Studio for loaded models (advanced troubleshooting).",
    dataSource:
      "`lms ps --json` via `GET /api/lms/ps` when you open this section.",
    underTheHood: [],
    caveats: "Shape depends on LM Studio version; collapse when not needed.",
  },
  activityFilters: {
    purpose:
      "Time range, models, ingest channel, and HTTP path prefix. Summary and every tab share this scope.",
    dataSource: "`GET /api/analytics/*` with your scope params.",
    underTheHood: [
      "Token and TPS aggregates read `completion_observations` with your model / `ingest_channel` / `pathPrefix` clauses.",
      "**LM diagnostics log** (`ingest_channel=lms_log`) comes from `lms log stream --source model --json --stats` (LM defaults to both `llm.prediction.input` and `llm.prediction.output`; the dashboard ingests completions from output lines and correlates session/thread keys from matching input lines when needed). It captures LM Studio UI, LM Link, and other clients that hit LM directly.",
      "`http_errors` in the summary response counts `events` rows in the wall-clock window only — those counts intentionally ignore model/path filters so infra failures stay visible.",
    ],
  },
  hardwareCharts: {
    purpose:
      "Host telemetry over time, optionally filtered to intervals where a model was loaded.",
    dataSource:
      "`metric_samples` (+ `active_models_json` from parsed `lms ps --json`).",
    underTheHood: [
      "Each tick: `lms ps --json`; on Apple Silicon, optional `macmon` and root `powermetrics`.",
      "`GET /api/metrics/hardware` with optional `modelKey`.",
    ],
  },
  hardwareCpu: {
    purpose:
      "CPU utilization aggregated into time buckets for the selected window.",
    dataSource:
      "`GET /api/metrics/hardware` → AVG(cpu_*) over `metric_samples`.",
    underTheHood: ["Node: systeminformation host load metrics."],
  },
  hardwareGpu: {
    purpose:
      "GPU utilization from IOReport-style telemetry (not necessarily the same as a driver “GPU %” slider).",
    dataSource: "`metric_samples.gpu_util` (0–100).",
    underTheHood: [
      "Apple Silicon: [`macmon`](https://github.com/vladkens/macmon) `gpu_usage` tuple — second field is **load vs max frequency** (0–1), converted to percent; averaged across several `macmon pipe` lines per poll.",
      "The sampler **does not** use `systeminformation` `graphics.controllers[].utilizationGpu` on Apple Silicon, because it often disagrees with macmon/IOReport.",
      "Optional root `powermetrics` can still supply `gpu_util` from `idle_ratio` when macmon is off.",
    ],
    caveats:
      "Install `macmon` (`brew install macmon`) for stable Apple Silicon GPU load; Intel / discrete GPUs may still use driver metrics when macmon is unavailable.",
  },
  hardwareMem: {
    purpose:
      "Physical RAM used plus GPU framebuffer / VRAM used when the graphics driver reports it, in one GiB scale.",
    dataSource:
      "AVG(`mem_used_bytes`), AVG(`gpu_mem_used_bytes`), AVG(`gpu_mem_total_bytes`) from `metric_samples`.",
    underTheHood: [
      "RAM: `mem_used_bytes` from `systeminformation.mem()` — prefers **total − free**, then **`used`**, then **`active`** (we do not prefer `active` first on macOS; it only counts a subset of pages and can read far below Activity Monitor while much memory is wired or compressed).",
      "VRAM (discrete): primary `graphics.controllers[]` — `memoryUsed` / `memoryTotal` (MiB from `nvidia-smi`) or `vram` (MB) for capacity-only rows.",
      "VRAM (Apple Silicon): `systeminformation` often leaves `vram` null; sampler uses IORegistry `PerformanceStatistics` for **in-use** bytes (`In use system memory` / driver). **Total** is the machine’s **unified RAM** (`mem.total`) so the cap does not collapse when GPU allocations shrink after unloading models; if RAM total is unavailable, IORegistry alloc sums are used as a fallback.",
    ],
  },
  hardwareNet: {
    purpose:
      "Estimated network throughput on physical-style interfaces (loopback/tunnels/bridges excluded).",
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
    purpose:
      "Platform (IOReport), CPU package, and GPU power when exposed; SMC fan RPM on a second axis when available; battery pack in/out from `ioreg`.",
    dataSource:
      "AVG(`power_platform_watts`, `power_cpu_watts`, `power_gpu_watts`), AVG(`batt_power_in_w`, `batt_power_out_w`), AVG(`gpu_fan_speed`) from `metric_samples`.",
    underTheHood: [
      "Apple Silicon: primary source is [`macmon`](https://github.com/vladkens/macmon) (`cpu_power`, `gpu_power`, `sys_power` / `all_power`) — sudo-less IOReport, same class as Stats (mac-stats.com). Optional root `powermetrics` fills gaps when macmon is disabled.",
      "**Fan line:** `gpu_fan_speed` is the **maximum RPM** across SMC fans: preferred path is [`iSMC`](https://github.com/dkorunic/iSMC) `ismc fans -o json` when `LM_DASH_ISMC` is not `off` (install e.g. `brew install ismc`). Optional root `powermetrics -s smc` text parsing remains when `LM_DASH_POWERMETRICS_FAN` is not `off`, but many macOS versions no longer expose that sampler. macmon JSON does not include fans; `si.graphics` fan is not used on Apple Silicon to avoid PWM % masquerading as RPM.",
      "When macmon reports `sys_power` as 0 (SMC PSTR missing) but `all_power` is non-zero, the sampler stores `all_power` as `power_platform_watts`.",
      "Battery pack flow is **only** from `ioreg` (voltage × current). It is not merged into `power_platform_watts` so the two lines stay comparable without silent double-counting.",
    ],
    caveats: "Often partially null; never derived from CPU/GPU percent alone.",
  },
  hardwareDieTemp: {
    purpose:
      "Average CPU and GPU temperature when Apple Silicon exposes them (macmon SMC/HID averages).",
    dataSource: "AVG(`hw_cpu_temp_c`, `hw_gpu_temp_c`) from `metric_samples`.",
    underTheHood: [
      "Populated from [`macmon`](https://github.com/vladkens/macmon) JSON (`temp.cpu_temp_avg`, `temp.gpu_temp_avg`) — same sudo-less SMC/HID path Stats-style apps use.",
    ],
    caveats:
      "Sensor availability varies by chip and macOS version; null buckets are normal on Intel or without macmon.",
  },
  activitySummary: {
    purpose:
      "Headline counts for **completion_observations** rows in the filter window: tokens, TPS, thread/session aggregates, plus HTTP error events from a separate log.",
    dataSource: "`GET /api/analytics/summary`.",
    underTheHood: [
      "Each row is one recorded completion (dashboard chat/test, LM diagnostics ingest, or legacy proxy-era data), not every LM Studio interaction.",
      "`avg_tps` is SQLite `AVG(tps)` — null TPS values are skipped, so the mean is over runs that carried a speed sample unless every row is null.",
      "`http_errors` counts `events` rows with `type = 'http_error'` in the same **wall-clock** window only; it does **not** apply the Activity model / path / `via_proxy` filters used on completion rows.",
      "`unique_conversations`, `n_with_thread_id`, and `avg_completion_tokens_per_thread` derive from `conversation_id`.",
      "`unique_lm_studio_sessions`, `n_with_lm_studio_session_id`, and `avg_completion_tokens_per_lm_session` derive from `lm_studio_session_id` (LM `response_id` or root `id`).",
    ],
  },
  activityThroughput: {
    purpose:
      "Bucketed prompt/output tokens and TPS; optional single-model line. `observation_n` = rows aggregated into each bucket.",
    dataSource:
      "`GET /api/analytics/timeseries` with `maxPoints`; optional `throughputModel` (exact model string).",
    underTheHood: [
      "Bucket size scales with span and `maxPoints`.",
      "When `throughputModel` is set, SQL adds `AND model = ?` and ignores the multi-value `models` CSV filter for that request so the series is unambiguous.",
      "Each bucket includes `avg_ttft_ms` and `ttft_samples` from rows with non-null `time_to_first_token_ms` (SSE TTFT capture).",
    ],
  },
  activityTrendsModels: {
    purpose:
      "Compare how each model’s workload or average speed moves across the same wall-clock buckets as the throughput chart.",
    dataSource:
      "`GET /api/analytics/timeseries-by-model` with `maxPoints` and optional `topModels` (1–12, default 6).",
    underTheHood: [
      "Without a `models` filter, the server picks the top N models by total completion tokens in the window, then returns `GROUP BY bucket_ts, TRIM(model)` aggregates.",
      "With `models` set (Activity scope), every listed model (up to 12) is included; `topModels` is ignored.",
      "Metrics are computed inside each bucket only (SQLite `AVG` / `SUM` / `COUNT` per bucket and model).",
    ],
    caveats:
      "TTFT averages need streamed rows with `time_to_first_token_ms`; sparse buckets show as gaps.",
  },
  activityTrendsSessions: {
    purpose:
      "See whether traffic is spread across more LM-assigned completion ids over time, alongside mean decode speed per bucket.",
    dataSource: "`GET /api/analytics/timeseries-sessions` with the same range and filters as other Activity analytics.",
    underTheHood: [
      "`unique_lm_sessions` = `COUNT(DISTINCT TRIM(lm_studio_session_id))` per bucket (empty ids excluded).",
      "`avg_tps` uses the same conditional average as elsewhere (non-null, non-negative `tps` only).",
    ],
    caveats:
      "Session counts depend on LM Studio returning stable ids in responses; retries can share one id.",
  },
  activityDaily: {
    purpose:
      "Per-calendar-day prompt and completion token totals that respect Activity filters.",
    dataSource:
      "`GET /api/analytics/daily` (same `from` / `to` / `models` / `ingestChannel` / `pathPrefix` as summary).",
    underTheHood: [
      "SQLite `strftime('%Y-%m-%d', datetime(ts/1000, 'unixepoch'))` groups rows into UTC days.",
    ],
    caveats:
      "Same UTC caveat as calendar heatmaps; not mixed with sampler `rollups_daily` (unfiltered UTC rollups).",
  },
  activityPatterns: {
    purpose:
      "One heatmap for hour × weekday plus an hour-of-day profile for the selected calendar metric.",
    dataSource:
      "`GET /api/analytics/calendar` rows aggregated client-side for the profile chart.",
    underTheHood: [
      "Profile bars sum the chosen metric for each clock hour across all returned calendar rows (all weekdays in the filter window).",
    ],
    caveats:
      "Profile is not normalized by number of distinct weekdays; use it as a coarse clock-hour shape.",
  },
  activitySessions: {
    purpose:
      "Per **LM Studio session id** (`lm_studio_session_id`): summed prompt/output tokens, mean TPS, observation span, and streaming timing when present on completion rows (LM diagnostics ingest or legacy SQLite rows).",
    dataSource:
      "`GET /api/analytics/sessions` (same `from` / `to` / `models` / `ingestChannel` / `pathPrefix` as other Activity analytics; optional `limit`, default 150).",
    underTheHood: [
      "Sessions are `GROUP BY TRIM(lm_studio_session_id)` over `completion_observations` in the window.",
      "LM diagnostics copies `response_id` / root `id` into `lm_studio_session_id` when present (`metadata` + fallbacks).",
      "If LM omits ids: **`LM_DASH_SYNTHETIC_DIAGNOSTICS_IDS`** + **`LM_DASH_DIAGNOSTICS_CONV_GAP_MS`** (defaults on / 3 min) assign shared **`lms_ses_*`** keys per model burst so multi-turn chats aggregate.",
      "`avg_ttft_ms` = mean of `time_to_first_token_ms` (first streamed output chunk vs stream start) on SSE completions where detection ran.",
      "`avg_stream_ms` = mean of `stream_elapsed_ms` (wall time for the full SSE response).",
      "`wall_span_ms` = `MAX(ts) - MIN(ts)` across rows in the group (telemetry write times, not model runtime).",
    ],
    caveats:
      "Non-streaming JSON completions and older rows have null TTFT / stream columns. Multiple observations sharing one id (retries) are averaged and summed together.",
  },
  activityConversations: {
    purpose:
      "Per **conversation thread**: one aggregated row per trimmed **`COALESCE(conversation_id, lm_studio_session_id)`** (LM diagnostics or legacy SQLite).",
    dataSource:
      "`GET /api/analytics/conversations` (same `from` / `to` / `models` / `ingestChannel` / `pathPrefix` as other Activity analytics; optional `limit`, default 150).",
    underTheHood: [
      "Rows group by **`COALESCE(conversation_id, lm_studio_session_id)`** (trimmed). Synthetic **`lms_ses_*`** burst keys follow the same rules as the LM sessions tab (see env vars there).",
      "`n_lm_sessions` = COUNT(DISTINCT `lm_studio_session_id`) in the group — usually one LM completion id per user turn.",
      "Token sums, TPS, TTFT, stream, and API cache columns use the same definitions as the per-LM-session table.",
      "Standalone LM HTTP proxy: optional `X-LM-Dash-Conversation-Id` header (8–128 chars, stripped before upstream) or JSON `dash_conversation_id` / `_lmDashConversationId` (stripped from the forwarded body). Header wins over body when both are set. Completion stats for new traffic still come from LM diagnostics log ingest, not from the proxy.",
      "Older SQLite rows may have populated `conversation_id` from legacy proxy behaviour; `lms log` rows use fields on `llm.prediction.output` plus `metadata` when LM provides them.",
    ],
    caveats:
      "For multi-turn grouping on traffic that still writes completion rows, reuse the same thread key on every request (dashboard Chat id, or LM ingest when that field is populated).",
  },
  activityModelsTable: {
    purpose:
      "Per-model workload in the window (observation rows, tokens, average TPS, average TTFT when SSE timing was captured).",
    dataSource: "`GET /api/analytics/models`.",
    underTheHood: [
      "Grouped SQL on `completion_observations`; `n` counts rows.",
      "`avg_ttft_ms` averages `time_to_first_token_ms` over rows where it is non-null; `ttft_samples` counts those rows.",
    ],
  },
  activityCalendar: {
    purpose:
      "Heatmap grid (Sun–Sat × hour) for a selectable metric: completion tokens, runs, LM session ids, threads, or model diversity.",
    dataSource:
      "`GET /api/analytics/calendar` (same `from` / `to` / `models` / `ingestChannel` / `pathPrefix` filters as summary).",
    underTheHood: [
      "SQLite `strftime('%H')` and `strftime('%w')` on `completion_observations.ts` (UTC wall via `unixepoch`).",
      "`uniq_conversations` = COUNT(DISTINCT) of non-empty **`COALESCE(conversation_id, lm_studio_session_id)`** (trimmed); `uniq_models` = COUNT(DISTINCT) of non-empty `model`.",
      "`uniq_lm_studio_sessions` = COUNT(DISTINCT) of non-empty `lm_studio_session_id` (from LM `response_id` or root `id` in JSON/SSE).",
    ],
  },
  activityCalLmSessions: {
    purpose:
      "How many distinct LM-assigned completion/session identifiers appear in each hour × weekday cell.",
    dataSource:
      "`GET /api/analytics/calendar` field `uniq_lm_studio_sessions`.",
    underTheHood: [
      "Parsed from streamed or JSON responses: prefers `response_id` (e.g. stateful `resp_…`), else OpenAI-compat root `id` (e.g. `chatcmpl-…`).",
      "Stored on each completion row as `lm_studio_session_id` when LM diagnostics ingest captured it (or on legacy SQLite rows).",
    ],
  },
  activityCalRuns: {
    purpose:
      "How many completion observation rows landed in each hour × weekday bucket.",
    dataSource: "`GET /api/analytics/calendar` field `n`.",
    underTheHood: [],
  },
  activityCalThreads: {
    purpose:
      "Distinct conversation threads (non-empty `conversation_id`) active in each slot — not a separate LM Studio “session” UUID.",
    dataSource: "`GET /api/analytics/calendar` field `uniq_conversations`.",
    underTheHood: [
      "Populated when `conversation_id` is set (dashboard Chat, LM ingest when present, legacy proxy `X-LM-Dash-Conversation-Id` / `dash_conversation_id`, or legacy proxy fallback to LM completion id per request).",
    ],
  },
  activityCalModels: {
    purpose:
      "How many different model identifiers appear in each slot (diversity / switching).",
    dataSource: "`GET /api/analytics/calendar` field `uniq_models`.",
    underTheHood: ["Distinct non-empty `model` values per bucket."],
  },
  activityLeaderboards: {
    purpose:
      "Top models by total tokens, prompt tokens, completion tokens, average TPS, or lowest average TTFT (min sample threshold for TPS and TTFT boards).",
    dataSource: "`GET /api/analytics/leaderboards`.",
    underTheHood: [
      "Five ranked queries over `completion_observations` with the same filter clauses as other Activity analytics.",
      "Total tokens = sum of `prompt_tokens` + `completion_tokens` per model.",
      "`topByAvgTtft` ranks models with `AVG(time_to_first_token_ms)` ascending (faster first), requiring at least three rows with non-null TTFT in the window.",
    ],
  },
  infoAbout: {
    purpose: "What this dashboard is for and how it relates to LM Studio.",
    dataSource: "Static copy; build metadata from `GET /api/meta`.",
    underTheHood: [],
  },
  infoSecurity: {
    purpose: "High-level security posture for self-hosted use.",
    dataSource: "Static guidance aligned with server env flags.",
    underTheHood: [
      "`API_KEY`, `REQUIRE_API_KEY_FOR_READS`, `HOST`, proxy settings.",
    ],
  },
  infoRetention: {
    purpose: "Where telemetry is stored and how long it is kept.",
    dataSource:
      "SQLite path from `DB_PATH`; retention from `METRICS_RETENTION_DAYS`.",
    underTheHood: [
      "Sampler and completion writers (dashboard chat, LM log ingest, legacy data) call `insertMetricSample` / `insertCompletion`.",
    ],
  },
  infoMeta: {
    purpose: "Process and package versions for support and debugging.",
    dataSource:
      "`GET /api/meta` reads `server/package.json` and `process.version`.",
    underTheHood: ["Fastify route in `server/src/routes/api.ts`."],
  },
  infoSnapshot: {
    purpose:
      "Live bind address, LM base URL, proxy toggle, and retention window from the running server (no secrets).",
    dataSource:
      "`GET /api/config` (same payload as Settings; API key presence is boolean only).",
    underTheHood: [
      "Requires read auth when `REQUIRE_API_KEY_FOR_READS` or browser key is used.",
    ],
  },
  infoLocalUrl: {
    purpose:
      "A stable URL on this machine plus LAN IPv4 URLs discovered from the host network interfaces.",
    dataSource:
      "`GET /api/config`: `dashboardLocalUrl` (bind-aware, often 127.0.0.1), `dashboardLanIpv4`, `dashboardLanUrls`.",
    underTheHood: [
      "When bind is `0.0.0.0` or `::`, loopback URL uses `127.0.0.1` for same-machine use.",
      "LAN list uses `os.networkInterfaces()` non-internal IPv4 (e.g. 192.168.x.x).",
    ],
  },
  /** Info page: merged URLs + bind/LM/proxy/retention (replaces separate Local URL + Snapshot panels). */
  infoConnection: {
    purpose:
      "Reach this dashboard from loopback and LAN, and read live bind address, LM REST base, optional HTTP proxy, and metrics retention from the running server (no secrets).",
    dataSource:
      "`GET /api/config` (same payload as Settings; API key presence is boolean only).",
    underTheHood: [
      "`dashboardLocalUrl` is bind-aware; when bind is `0.0.0.0` or `::`, loopback URL uses `127.0.0.1` for same-machine use.",
      "LAN URLs use `os.networkInterfaces()` non-internal IPv4 (e.g. 192.168.x.x).",
      "Requires read auth when `REQUIRE_API_KEY_FOR_READS` or browser key is used.",
    ],
  },
  modelsInventory: {
    purpose: "Disk inventory and VRAM/runtime state from LM Studio CLI.",
    dataSource: "`GET /api/lms/ls` and `GET /api/lms/ps` (`lms ls` / `lms ps` JSON).",
    underTheHood: [],
  },
  modelsLoad: {
    purpose:
      "Load a model into LM Studio with optional GPU, context window (compile), parallel, TTL, identifier.",
    dataSource: "Mutations require `X-API-Key` when configured.",
    underTheHood: [
      "`lms load …` (flags built server-side from JSON body).",
      "Sampling controls (temperature, seed, max tokens, top‑p, etc.) are not `lms load` flags — configure them in LM Studio after load (Inference tab / chat).",
    ],
  },
  lmsLocalApi: {
    purpose:
      "Start or stop LM Studio’s OpenAI-compatible local HTTP API from the dashboard (`lms server start` / `stop`), so you can run `lms` headless without using the LM Studio GUI for the server toggle.",
    dataSource:
      "`GET /api/lms/server/status`, `POST /api/lms/server/start`, `POST /api/lms/server/stop` (server runs your configured `lms` binary).",
    underTheHood: [
      "`lms ps` can show a loaded model while `lms server status` reports the API off — weights in memory and the REST server are separate.",
      "“LM HTTP reachable” uses the dashboard sampler’s last check to `LM_BASE_URL` (e.g. `/api/v0/models`), not the CLI status string.",
    ],
    caveats:
      "Start/stop require dashboard write auth when `API_KEY` is set. Port and bind must match `LM_BASE_URL` in the server environment.",
  },
  modelsRemove: {
    purpose:
      "Remove a downloaded model directory or file from the LM Studio models folder.",
    dataSource:
      "`POST /api/models/remove-download` with strict path allowlisting.",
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
    underTheHood: [
      "`lms log stream` with optional `--source`, `--filter`, `--json`.",
    ],
    caveats: "May include prompts; protect with API key and LAN settings.",
  },
  settingsNetwork: {
    purpose: "Control whether the dashboard binds to LAN addresses.",
    dataSource: "`POST /api/settings/network` → `server-prefs.json`.",
    underTheHood: ["Process must be restarted when bind address changes."],
  },
  settingsApiKey: {
    purpose:
      "Store the shared secret in this browser so each request can send X-API-Key (or Bearer) to the dashboard server.",
    dataSource:
      "localStorage in this origin; server validates against `API_KEY`.",
    underTheHood: [
      "Never logged by the dashboard client bundle intentionally.",
    ],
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
    purpose:
      "How much live completion detail is retained for the Overview strip when a feed provides parsed SSE chunks.",
    dataSource:
      "`POST /api/settings/live-preview` → `server-prefs.json`; honored by `noteSseDataLineFromChunk`.",
    underTheHood: [
      "Modes: off (no in-memory live strip), metadata, redacted snippets, opt-in full stream buffer.",
      "The HTTP proxy is pass-through and no longer feeds live activity; the strip is often empty unless another path emits chunks.",
    ],
  },
  settingsModelDefaults: {
    purpose:
      "Default `lms load` flags and recent model keys stored server-side.",
    dataSource: "`POST /api/settings/model-defaults` → `server-prefs.json`.",
    underTheHood: ["Merged into load forms on the Models page."],
  },
  settingsLmConnectivity: {
    purpose:
      "Toggle the LM Studio HTTP proxy and set the LM Studio API Bearer token from the UI (stored in server preferences, layered on environment defaults).",
    dataSource:
      "`POST /api/settings/proxy` and `POST /api/settings/lm-api-token`; preferences live in `server-prefs.json`. The API never returns the raw token.",
    underTheHood: [
      "Effective values merge `runtime` prefs with `PROXY_*` and `LM_API_TOKEN` environment variables.",
      "Saving proxy settings restarts the proxy listener in the Node process.",
      "`dashboardLanUrls` / `proxyLanUrls` list non-loopback IPv4s from `os.networkInterfaces()` for other devices on the LAN.",
    ],
  },
  settingsTelemetry: {
    purpose:
      "Adjust sampler cadence, LM Studio polling, metrics retention, and optional macOS hardware collectors without editing `.env` on every machine.",
    dataSource:
      "`GET /api/config` exposes effective values plus `telemetryEnvDefaults` and `telemetryPrefKeys`; `POST /api/settings/telemetry` updates `server-prefs.json`.",
    underTheHood: [
      "Each knob maps to an environment variable (for example `SAMPLE_INTERVAL_MS`, `LM_DASH_MACMON_INTERVAL_MS`); prefs override env for that process.",
      "Sample interval changes reschedule the sampler timer without restarting Node.",
      "Binary paths (`LM_DASH_MACMON_PATH`, `LM_DASH_POWERMETRICS_PATH`) remain env-only for security.",
    ],
    caveats:
      "`lmPollIntervalMs` must stay greater than or equal to the effective sample interval.",
  },
  telemetryFieldSampleInterval: {
    purpose:
      "How often the dashboard writes a new combined hardware + LM snapshot row to SQLite.",
    dataSource:
      "`SAMPLE_INTERVAL_MS` in `.env`; optional `sampleIntervalMs` in `server-prefs.json` (this UI).",
    underTheHood: [
      "Changing this value reschedules the sampler loop without restarting the Node process.",
      "Shorter intervals mean smoother charts but more CPU, subprocess spawns, and disk activity.",
    ],
  },
  telemetryFieldLmPoll: {
    purpose:
      "Minimum time between fresh `lms ps --json` runs inside the sampler (loaded model keys + `active_models_json`).",
    dataSource:
      "`LM_POLL_INTERVAL_MS` in `.env` (optional); merged with prefs. If unset in env, at least max(sample interval, 30s) for `lms ps`.",
    underTheHood: [
      "Must be greater than or equal to the effective sample interval.",
      "Between polls, the last `lms ps` + last catalog JSON are reused so hardware can still sample every tick.",
      "`GET /api/v0/models` runs at most once per 5 minutes when LM HTTP last succeeded (faster retry while `lm_api_ok` is false).",
    ],
  },
  telemetryFieldLmsPsCache: {
    purpose:
      "How long to reuse the parsed result of `lms ps --json` before spawning the CLI again.",
    dataSource: "`LMS_PS_CACHE_MS` in `.env`; optional prefs override.",
    underTheHood: [
      "A short TTL reduces subprocess churn when the sampler runs often.",
      "Set to `0` to always fetch a fresh `lms ps` (heavier on CPU).",
    ],
  },
  telemetryFieldCacheLogIngest: {
    purpose:
      "Run background `lms log stream` ingest: server JSON lines into `cache_log_events` (prompt cache text), and model output JSON into `completion_observations` with `ingest_channel=lms_log` (stats from `llm.prediction.output` — LM UI, LM Link, direct clients).",
    dataSource:
      "`LM_DASH_CACHE_LOG_INGEST` in `.env` (default on); optional `cacheLogIngest` in `server-prefs.json` overrides.",
    underTheHood: [
      "Server stream: parses NDJSON `server.log` lines for `Prompt cache: using X/Y tokens from cache`.",
      "Model stream: `llm.prediction.output` + `stats` object → token/TPS rows in `completion_observations` (`ingest_channel=lms_log`).",
      "Disabling kills both long-running `lms` subprocesses immediately.",
    ],
    caveats: "Log-derived cache totals are approximate and not filtered by model/path like completion rows.",
  },
  telemetryFieldMetricsJsonMax: {
    purpose:
      "Maximum characters stored for embedded hardware / model JSON blobs on each metric row.",
    dataSource: "`METRICS_JSON_MAX_CHARS` in `.env`; optional prefs override.",
    underTheHood: [
      "Very large payloads are truncated with a marker so SQLite rows stay bounded.",
      "Raise this if you need more of the raw JSON for troubleshooting (at the cost of DB size).",
    ],
  },
  telemetryFieldRetention: {
    purpose:
      "How long raw metric samples are intended to be retained before pruning.",
    dataSource: "`METRICS_RETENTION_DAYS` in `.env`; optional prefs override.",
    underTheHood: [
      "The server prunes old rows on a best-effort schedule; very high values grow the database.",
    ],
  },
  telemetryFieldPowermetrics: {
    purpose:
      "Whether to spawn macOS `/usr/bin/powermetrics` (root) to supplement package power and related fields.",
    dataSource:
      "`LM_DASH_POWERMETRICS` (`off` | `on` | `auto`); optional prefs override. Path stays env-only (`LM_DASH_POWERMETRICS_PATH`).",
    underTheHood: [
      "`auto` attempts powermetrics on Apple Silicon when the binary is available; it still requires a privileged process.",
    ],
    caveats:
      "Without sudo or passwordless sudo for powermetrics, `on` may produce no data.",
  },
  telemetryFieldPowermetricsInterval: {
    purpose:
      "Minimum spacing between powermetrics subprocess runs when that collector is active.",
    dataSource:
      "`LM_DASH_POWERMETRICS_INTERVAL_MS` in `.env`; optional prefs override.",
    underTheHood: [
      "Powermetrics is relatively heavy; this prevents overlapping root spawns.",
      "Defaults and minimums are conservative so privileged sampling does not run in tight loops.",
    ],
  },
  telemetryFieldPowermetricsFan: {
    purpose:
      "Whether to run an optional powermetrics SMC text pass aimed at fan RPM (legacy; often unavailable on current macOS).",
    dataSource:
      "`LM_DASH_POWERMETRICS_FAN` (`off` | `on` | `auto`); optional prefs override.",
    underTheHood: [
      "When not `off`, the sampler may spawn an extra privileged powermetrics invocation independent of the main power pass.",
      "Prefer `LM_DASH_ISMC` + `brew install ismc` because `-s smc` is unrecognized on many Sequoia+ builds.",
    ],
    caveats: "Adds another privileged powermetrics invocation when enabled; may yield no RPM even as root.",
  },
  telemetryFieldIsmcEnv: {
    purpose:
      "Read SMC fan RPM via the `ismc` CLI (`fans -o json`) without depending on powermetrics SMC sampler support.",
    dataSource:
      "`LM_DASH_ISMC`, `LM_DASH_ISMC_INTERVAL_MS`, `LM_DASH_ISMC_PATH` in `.env` only (not overridden by server-prefs telemetry).",
    underTheHood: [
      "Default `LM_DASH_ISMC=auto` tries `ismc` on PATH (or `LM_DASH_ISMC_PATH`) on Apple Silicon; missing binary is skipped quietly after the first ENOENT.",
      "Throttle uses `LM_DASH_ISMC_INTERVAL_MS` (defaults align with powermetrics spacing).",
    ],
    caveats: "SMC access may still require running the dashboard process with sufficient privileges on some machines.",
  },
  telemetryFieldMacmon: {
    purpose:
      "Whether to use the `macmon` CLI for sudo-less Apple Silicon power, GPU load, and thermals.",
    dataSource:
      "`LM_DASH_MACMON` (`off` | `on` | `auto`); optional prefs override. Install path stays env-only (`LM_DASH_MACMON_PATH`).",
    underTheHood: [
      "`auto` tries macmon when the host looks like Apple Silicon and the binary exists.",
    ],
  },
  telemetryFieldMacmonInterval: {
    purpose:
      "How often to invoke macmon-related collection during the sampler tick.",
    dataSource:
      "`LM_DASH_MACMON_INTERVAL_MS` in `.env`; optional prefs override.",
    underTheHood: [
      "Can be shorter or longer than the global sample interval depending on how aggressively you want macmon data refreshed.",
      "Out-of-the-box defaults space macmon runs so IOReport work stays light on laptops.",
    ],
  },
  telemetryFieldMacmonSample: {
    purpose:
      "Wall-clock window passed to `macmon pipe` so each line aggregates recent activity.",
    dataSource:
      "`LM_DASH_MACMON_SAMPLE_MS` in `.env`; optional prefs override.",
    underTheHood: [
      "Longer windows smooth noisy power readings; shorter windows react faster to spikes.",
    ],
  },
  telemetryFieldMacmonPipeSamples: {
    purpose:
      "How many consecutive `macmon pipe` lines to read and average per poll for stability.",
    dataSource:
      "`LM_DASH_MACMON_PIPE_SAMPLES` in `.env`; optional prefs override.",
    underTheHood: [
      "More lines reduce jitter from a single snapshot at the cost of slightly more CLI work per tick.",
      "The default of one line minimizes subprocess and IOReport load per poll.",
    ],
  },
  telemetryFieldMacmonUrl: {
    purpose:
      "Optional HTTP base URL for a `macmon serve` JSON endpoint instead of (or in addition to) the CLI.",
    dataSource: "`LM_DASH_MACMON_URL` in `.env`; optional prefs override.",
    underTheHood: ["Leave empty to rely on the local `macmon` binary only."],
    caveats:
      "Must be a valid URL when set; the dashboard does not start `macmon serve` for you.",
  },
  telemetryFieldResetAll: {
    purpose:
      "Drop every telemetry-related key from server preferences so all knobs fall back to environment defaults.",
    dataSource:
      '`POST /api/settings/telemetry` with `{ "resetToEnvironment": true }`.',
    underTheHood: [
      "Does not delete your `.env` file; it only clears the `telemetry` object in `server-prefs.json`.",
    ],
  },
  settingsProxyDoc: {
    purpose:
      "How LAN access, LM base URL, and the optional HTTP forward proxy relate.",
    dataSource: "Static guidance; live values from `GET /api/config`.",
    underTheHood: [
      "`LM_BASE_URL` is where the dashboard calls LM Studio REST.",
      "`PROXY_ENABLED` + `PROXY_PORT` expose a forward proxy to LM (optional `stream_options` / usage injection on eligible requests). The proxy does **not** write completion rows to SQLite — analytics use `lms log stream` ingest and dashboard chat paths.",
    ],
  },
  bottomBar: {
    purpose:
      "Left: tokens/s, host sample link, loaded models; small screens add sample age, bind, LM URL, reachability. Right: proxy, sampler, API lock. **LMS** lives in the header.",
    dataSource:
      "`GET /api/overview/dashboard`; `GET /api/health` and `GET /api/config` for bind, LM URL, proxy, sampler, API lock.",
    underTheHood: [
      "TPS is an arithmetic mean over completion rows in each window (not token-weighted).",
      "VRAM pair is `gpu_mem_used_bytes` / `gpu_mem_total_bytes` from the latest `metric_samples` row (Apple Silicon often uses IORegistry-backed totals; may be null if the probe has nothing to read).",
    ],
  },
};
