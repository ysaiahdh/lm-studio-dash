# Configuration

## Environment variables

Loaded with **`dotenv`** from **`.env`** at the repo root. Schema and defaults live in **`server/src/env.ts`**; invalid combinations fail fast at startup with Zod errors.

### Server & database

| Variable | Role |
|----------|------|
| `PORT` | Fastify listen port (default **8787**). |
| `HOST` | Declared bind address; effective bind also follows `server-prefs.json` **`serveOnLan`**. |
| `DB_PATH` | SQLite file path (default **`./data/lm-dash.db`**). |
| `CORS_ORIGIN` | CORS allow list or **`*`**. |

### LM Studio

| Variable | Role |
|----------|------|
| `LM_BASE_URL` | OpenAI-compatible base URL for LM Studio (default **`http://127.0.0.1:1234`**). |
| `LM_API_TOKEN` | Bearer token for LM HTTP calls when LM Studio requires auth. |
| `LMS_PATH` | Explicit path to **`lms`** when not on `PATH`. |
| `LMSTUDIO_MODELS_ROOT` | Filesystem root for on-disk models (labels, delete safety). |
| `DISK_CHECK_PATH` | Mount hint for free-space checks before downloads. |

### Security & API access

| Variable | Role |
|----------|------|
| `API_KEY` | Shared secret: when set, mutating routes require it (see [api.md](api.md)). |
| `REQUIRE_API_KEY_FOR_READS` | **`true`** extends protection to read routes that opt into **`assertReadAuth`**. |
| `LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY` | When **`API_KEY`** is set: whether trusted LAN peers receive auto-injected key behavior vs loopback-only. |

### Sampling & telemetry

| Variable | Role |
|----------|------|
| `SAMPLE_INTERVAL_MS` | Hardware + DB sample cadence. |
| `LM_POLL_INTERVAL_MS` | Minimum spacing for **`lms ps`** inside the sampler (optional; must be ≥ **`SAMPLE_INTERVAL_MS`** if set). Catalog **`GET /api/v0/models`** in the sampler is capped separately (~**5 min** when LM HTTP is healthy). |
| `LMS_PS_CACHE_MS` | Short TTL cache for **`lms ps`** subprocess output. |
| `METRICS_JSON_MAX_CHARS` | Truncation cap for large JSON blobs on samples. |
| `METRICS_RETENTION_DAYS` | Retention window consumed by telemetry pruning. |

### Optional completion proxy

| Variable | Role |
|----------|------|
| `PROXY_ENABLED` / `PROXY_PORT` | In-process HTTP proxy for capturing completions toward analytics. |
| `PROXY_NON_SSE_RECORD_MAX_BYTES` | Non-SSE responses: max bytes buffered server-side to parse completion JSON while streaming the body to the client (default **512 KiB**). |
| `PROXY_SSE_LINE_CARRY_MAX_CHARS` | SSE: max UTF-8 carry when a `data:` line has not yet ended with `\n` (pathological stream guard; default **256 KiB**). |
| `LIVE_ACTIVITY_PARSE_STRIDE` | Live activity: only **`JSON.parse`** every Nth completion SSE `data:` line (**`1`** = every line). Reduces CPU when many concurrent streams hit the proxy. |

### Apple Silicon collectors

| Variable | Purpose |
|----------|---------|
| `LM_DASH_MACMON` | **`off`** / **`on`** / **`auto`** — integrate `macmon` pipe or URL. |
| `LM_DASH_MACMON_URL` | Optional **`http://…/json`** when using **`macmon serve`**. |
| `LM_DASH_MACMON_PATH` | Binary override. |
| `LM_DASH_MACMON_INTERVAL_MS` | Poll throttle. |
| `LM_DASH_MACMON_SAMPLE_MS` | Passed to macmon **`-i`**. |
| `LM_DASH_MACMON_PIPE_SAMPLES` | Lines read per poll from **`macmon pipe`**. |
| `LM_DASH_POWERMETRICS` | **`off`** / **`on`** / **`auto`** — root **`powermetrics`** for extra power metrics. |
| `LM_DASH_POWERMETRICS_INTERVAL_MS` | Throttle. |
| `LM_DASH_POWERMETRICS_PATH` | Binary override. |
| `LM_DASH_POWERMETRICS_FAN` | Optional SMC fan pass via root `powermetrics` text output; **often broken** on current macOS (`-s smc` unrecognized). Prefer iSMC below. |
| `LM_DASH_ISMC` | **`off`** / **`on`** / **`auto`** — run [`iSMC`](https://github.com/dkorunic/iSMC) `ismc fans -o json` for fan RPM (default **`auto`**). |
| `LM_DASH_ISMC_INTERVAL_MS` | Throttle between `ismc` fan subprocess runs (default **25000**). |
| `LM_DASH_ISMC_PATH` | Binary override when `ismc` is not on `PATH`. |

Hardware values come from subprocess stdout or HTTP JSON as implemented in **`server/src/metricsSampler.ts`** and related modules — there is no JSON sidecar for hardware. On **Apple Silicon**, reported **VRAM total** is the host’s **unified RAM** ceiling (stable); **VRAM used** prefers IORegistry in-use counters so the gauge does not collapse when GPU allocations shrink after unloading models.

### Minimal host and UI load

- **Sampler:** Raising **`SAMPLE_INTERVAL_MS`**, turning **`LM_DASH_POWERMETRICS`** / **`LM_DASH_POWERMETRICS_FAN`** / **`LM_DASH_ISMC`** **off**, or using a longer **`LM_DASH_MACMON_INTERVAL_MS`** reduces subprocess and syscall churn on the inference machine.
- **LM polling:** **`LM_POLL_INTERVAL_MS`** spaces **`lms ps`**; when unset, at least **`max(SAMPLE_INTERVAL_MS, 30s)`** for that subprocess. Sampler **`GET /api/v0/models`** (stored catalog JSON) runs at most about once per **5 minutes** when the last LM HTTP check succeeded (Models page still talks to LM Studio on demand).
- **Cache log ingest:** **`LM_DASH_CACHE_LOG_INGEST=false`** stops the long-lived **`lms log stream`** subprocess if you do not need prompt-cache rows in SQLite.
- **Overview + shell strip:** The web UI shares one **`DashboardOverviewProvider`** poll (**12 s**, tab visible) for **`/api/overview/dashboard`** and **`/api/live/activity`**, avoiding duplicate dashboard requests when both the strip and Overview are open. Polling pauses when the strip is **hidden** and the route is not home **`/`**, to avoid background SQLite reads.

## `server-prefs.json`

Written next to the database directory by **`server/src/serverPrefs.ts`**. Persists operator choices without editing **`.env`**:

- LAN / bind posture (**`serveOnLan`**)
- Theme mode, live preview redaction level
- Telemetry overrides (intervals, macmon/powermetrics toggles, retention)
- Default **`lms load`** options and recent model keys

Changing bind address still requires **restarting** the Node process so the listen socket is recreated.

## Makefile and process control

From the repo root, **`make help`** lists targets. Background PID and log defaults: **`.lm-dash.pid`**, **`.lm-dash.log`** (gitignored). **`make up`** follows the log in the foreground; **Ctrl+C** stops the tail only — use **`make down`** to stop the server.

## Client-side preferences

The React app stores UI density, Activity window defaults, and filter presets under **`localStorage`** key **`lm-dash-ui-v1`** (`client/src/lib/uiPrefs.ts`). That is independent of **`server-prefs.json`**.
