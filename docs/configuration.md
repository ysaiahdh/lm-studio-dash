# Configuration

## Environment variables

Loaded via `dotenv` from `.env` at the repo root (see `server/src/env.ts` for defaults and validation). Invalid combinations fail at process start with Zod field errors.

| Variable | Role |
|----------|------|
| `PORT` | Fastify listen port (default `8787`). |
| `HOST` | Declared bind address in env; effective bind also depends on `server-prefs.json` `serveOnLan`. |
| `LM_BASE_URL` | LM Studio OpenAI-compatible base URL. |
| `LM_API_TOKEN` | Bearer token for LM HTTP calls when LM Studio requires auth. |
| `LMS_PATH` | Explicit path to `lms` when not found on `PATH`. |
| `API_KEY` | Shared secret for browser/clients; when set, mutations require it. |
| `REQUIRE_API_KEY_FOR_READS` | `true` forces key on read-protected routes. |
| `LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY` | When `API_KEY` set: auto-inject key for LAN peers vs loopback-only. |
| `DB_PATH` | SQLite file path (default `./data/lm-dash.db`). |
| `SAMPLE_INTERVAL_MS` | Hardware + DB sample cadence. |
| `LM_POLL_INTERVAL_MS` | Minimum spacing for LM HTTP + `lms ps` in sampler (optional; must be ≥ `SAMPLE_INTERVAL_MS` if set). |
| `LMS_PS_CACHE_MS` | Short TTL cache for `lms ps` subprocess results. |
| `METRICS_JSON_MAX_CHARS` | Truncation cap for large JSON blobs stored on samples. |
| `METRICS_RETENTION_DAYS` | Retention for rolled-up / pruning logic consumed by telemetry prefs. |
| `PROXY_ENABLED` / `PROXY_PORT` | Optional completion-capture HTTP proxy. |
| `CORS_ORIGIN` | CORS allowlist or `*`. |
| `LMSTUDIO_MODELS_ROOT` | Filesystem root for model files (delete safety, labels). |
| `DISK_CHECK_PATH` | Mount path hint for free-space checks before downloads. |
| `LM_DASH_POWERMETRICS*` / `LM_DASH_MACMON*` | Apple Silicon optional collectors (see table below). |

### Apple Silicon collectors

| Variable | Purpose |
|----------|---------|
| `LM_DASH_MACMON` | `off` / `on` / `auto` — integrate `macmon` pipe or URL. |
| `LM_DASH_MACMON_URL` | Optional `http://…/json` when using `macmon serve`. |
| `LM_DASH_MACMON_PATH` | Binary override. |
| `LM_DASH_MACMON_INTERVAL_MS` | Throttle between polls. |
| `LM_DASH_MACMON_SAMPLE_MS` | Passed to macmon `-i`. |
| `LM_DASH_MACMON_PIPE_SAMPLES` | Lines read per poll from `macmon pipe`. |
| `LM_DASH_POWERMETRICS` | `off` / `on` / `auto` — root `powermetrics` for extra power metrics. |
| `LM_DASH_POWERMETRICS_INTERVAL_MS` | Throttle. |
| `LM_DASH_POWERMETRICS_PATH` | Binary override. |
| `LM_DASH_POWERMETRICS_FAN` | Optional SMC fan pass (also root). |

There is no JSON sidecar for hardware: values come from subprocess stdout or HTTP JSON as implemented in `server/src/metricsSampler.ts` and related modules.

## `server-prefs.json`

Written next to the database directory by `server/src/serverPrefs.ts`. Stores operator choices that should survive restarts without editing `.env`:

- LAN / bind posture (`serveOnLan`)
- Theme mode, live preview redaction level
- Telemetry overrides (intervals, macmon/powermetrics toggles, retention)
- Default `lms load` options and recent model keys

Changing bind address still requires **restarting** the Node process so the listen socket is recreated.

## Makefile and process control

From repo root, `make help` lists targets. PID and log file default to **`.lm-dash.pid`** and **`.lm-dash.log`** (gitignored). `make up` tails the log in the foreground; **Ctrl+C** stops the tail, not necessarily the server — use **`make down`**.

## Client-side preferences

The React app stores UI density, Activity window defaults, and filter presets under **`localStorage`** key `lm-dash-ui-v1` (see `client/src/lib/uiPrefs.ts`). That is independent of `server-prefs.json`.
