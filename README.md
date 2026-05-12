# LM Studio Dash

Web dashboard next to **LM Studio** on the same machine: SQLite metrics, `lms` load/unload, optional HTTP proxy for completion analytics, and a React UI (LAN bind toggle stored in `server-prefs.json`).

### UI overview

**Top bar:** Overview, Models, Activity, Hardware, Downloads, Logs, theme, Settings, plus **Info**. **Bottom bar:** bind address, LM URL, LM reachability pill, proxy, sampler interval, sample age, API key mode, Logs link, optional LMS status. **Overview:** runtime status, throughput spark, power, live proxy activity, errors, on-demand `lms ps`. **Activity:** filtered analytics, presets, model picker. **Hardware:** CPU/GPU/memory/network/disk/power charts (Apple Silicon: **macmon** for GPU/chip power; optional root **powermetrics** for fan). **Logs:** `lms log stream` over SSE. **`/metrics`** → **`/hardware`**.

### Browser preferences

Density, default Activity window, and filter presets: **`localStorage`** key `lm-dash-ui-v1` under **Settings → Interface**. **Downloads** in the nav goes to **Models → Download**.

## Requirements

- **LM Studio** with **`lms`** on this OS: default paths `~/.cache/lm-studio/bin/lms`, `~/.lmstudio/bin/lms`, or **`PATH`**, unless **`LMS_PATH`** is set in `.env`.
- **Node.js 20+**

## Quick start

```bash
cp .env.example .env
# Edit .env: set API_KEY; adjust LM_BASE_URL and PORT if needed

make up          # install deps, build, start server in background, then follow logs
# Ctrl+C only stops log tail; server keeps running

make health      # sanity check (uses PORT= from make, default 8787)

make down        # stop the background server
```

**Open** `http://127.0.0.1:8787` (or your `PORT`). In **Settings**, paste the same **`API_KEY`** as in `.env` so the browser sends **`X-API-Key`** on protected routes.

On **Apple Silicon** Macs, install **[macmon](https://github.com/vladkens/macmon)** (`brew install macmon`) so the **Hardware** page gets GPU load and chip power without sudo; see **Hardware metrics** below.

### Development (Vite + API)

```bash
make dev
```

Vite proxies `/api` to the server ([`client/vite.config.ts`](client/vite.config.ts)); default API port **8787** should match `.env`.

### Production-style run without `make up`

```bash
make install
make build-native
npm start
```

## Configuration

See [.env.example](.env.example). The server reads **`server-prefs.json`** next to the database for LAN bind and related prefs.

Other useful env knobs (see `.env.example`): **`LM_POLL_INTERVAL_MS`** / **`LMS_PS_CACHE_MS`** to throttle `lms ps` + model polling vs hardware sampling, and **`METRICS_JSON_MAX_CHARS`** to cap stored `ps_json` / `models_json` payloads. Defaults favor **10s** hardware rows, **30s** LM poll floor when unset, and spaced **macmon** / **powermetrics** intervals so collectors stay light on laptops.

### Hardware metrics (Apple Silicon)

The **Hardware** page and `metric_samples` power/GPU fields use the same **sudo-less IOReport energy path** as menu-bar tools such as [Stats](https://mac-stats.com/) (via **[macmon](https://github.com/vladkens/macmon)**):

1. **Install macmon** (recommended): `brew install macmon` so `macmon` is on **`PATH`**, or set **`LM_DASH_MACMON_PATH`** to the binary.
2. **`LM_DASH_MACMON`** — `auto` (default), `on`, or `off`. In `auto`/`on`, the sampler runs **`macmon -i <ms> pipe -s <n>`**; default **`LM_DASH_MACMON_PIPE_SAMPLES`** is **1** (one line per poll) to limit IOReport work — raise it if you want multi-line averaging.
3. **`LM_DASH_MACMON_SAMPLE_MS`** (default **1200**) — per-sample window passed to macmon’s `-i`. **`LM_DASH_MACMON_PIPE_SAMPLES`** (default **1**) — pipe lines read per poll (averaged when > 1).
4. **`LM_DASH_MACMON_URL`** — optional `http://127.0.0.1:9090/json` if you run **`macmon serve`** instead of `pipe`.

**Optional root `powermetrics`** (`LM_DASH_POWERMETRICS`, default `auto`): can supplement package power / GPU energy when the Node process runs **as root** (or passwordless sudo for `/usr/bin/powermetrics`). **`LM_DASH_POWERMETRICS_FAN`** (default **`off`**): optional second SMC pass for **fan RPM** — also needs root; macmon’s JSON does **not** include fans.

**Fan without root:** sometimes **`systeminformation`** reports a value on **`graphics.controllers`**; otherwise fan stays empty unless you run the server with sufficient privileges for SMC.

There is **no** JSON sidecar for hardware overrides; telemetry is read directly from macmon and the OS.

### `spawn lms ENOENT`

The server runs **`lms`** as a subprocess. **ENOENT** means that path is not a runnable file.

Set **`LMS_PATH`** in `.env` to the real path (tilde expanded). IDEs often start Node with a minimal **`PATH`**, so **`lms`** on PATH in Terminal may still fail in the dashboard until **`LMS_PATH`** is set.

**Settings** shows **`resolvedLmsBinary`** so you can confirm what the running server uses.

## Makefile

From the repo root, **`make help`** lists targets. Common:

| Target | Purpose |
|--------|---------|
| `make up` | `env-check`, `npm ci`, `npm run build`, start `npm start` in background, **`tail -f`** `.lm-dash.log` |
| `make up-start` | Same without following logs |
| `make logs` | Follow `.lm-dash.log` |
| `make down` | Stop process recorded in `.lm-dash.pid` |
| `make restart` | `down` then `up-start` |
| `make dev` | Foreground Vite + API |
| `make health` | `curl` `/api/health` (uses **`NET_PORT`**: matches root `.env` **`PORT`** when you did not pass `PORT=` on the CLI) |

**`make up`:** Ctrl+C stops **only** the log tail; run **`make down`** to stop the server. PID and log: **`.lm-dash.pid`**, **`.lm-dash.log`** (gitignored). **`make help`** prints **`NET_PORT`** (resolved from `.env` when **`PORT`** was not set on the command line) so **`health`** / preflight match the running server.

## Testing

```bash
make typecheck
make test
```

- **Server:** `server/test/` (disposable SQLite via `server/test/setup-env.ts`).
- **Client:** Vitest + jsdom + Testing Library (`client/src/**/*.test.ts(x)`). Manual checklist: [docs/BROWSER_QA.md](docs/BROWSER_QA.md).

## LAN binding

**Settings → Local network** toggles bind; stored in **`server-prefs.json`**. After changing bind, **restart** the Node process (`make down` then `make up-start` or restart your terminal job). macOS may prompt for incoming connections for Node.

## Optional HTTP proxy

Set **`PROXY_ENABLED=true`** and **`PROXY_PORT`** in `.env`. Point clients at `http://<this-machine>:<PROXY_PORT>` so completions can be recorded in SQLite.
