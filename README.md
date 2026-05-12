# LM Studio Dash

Small web dashboard that sits next to LM Studio: health and hardware samples in SQLite, model inventory and load/unload via the `lms` CLI, optional HTTP proxy so you can count completion tokens from other machines, and a React UI (including a LAN bind toggle persisted on disk).

### UI overview

The app shell uses a **fixed top bar** (Overview, Models, Activity, Hardware, Downloads, Logs, theme, Settings) plus **Info** and a **bottom status bar** (listen address, LM base URL, proxy, sampler interval, last metric sample age, API key mode, quick link to Logs). **Overview** is the home dashboard (fleet, throughput, power, live proxy activity, errors, optional raw `lms ps` JSON). **Activity** is time-filtered completion analytics. **Hardware** charts CPU/GPU/memory/network/disk/power with optional **per-model** filtering. **Logs** streams **`lms log stream`** over authenticated SSE. **`/metrics`** redirects to **`/hardware`**.

## Requirements

- **LM Studio** on the machine you care about; the dashboard finds **`lms`** under **`~/.cache/lm-studio/bin`** or **`~/.lmstudio/bin`**, or on **`PATH`**, unless you set **`LMS_PATH`** in `.env`.
- **Node.js 20+** for local development or for building the static client the server can serve.
- **Docker** (optional) if you want the Compose workflow below.

## Configuration

Copy the example env file and set at least **`API_KEY`** (mutations from the UI require the same value as the `X-API-Key` header):

```bash
cp .env.example .env
```

All variables are documented in [.env.example](.env.example). The server also reads **`server-prefs.json`** next to the database for “serve on LAN” and theme defaults.

### `spawn lms ENOENT`

The server runs **`lms`** as a subprocess. **ENOENT** means Node could not use that path as an executable.

**Native (macOS / Linux):** If **`LMS_PATH`** is unset, the server looks for a file at **`~/.cache/lm-studio/bin/lms`** first, then **`~/.lmstudio/bin/lms`**, then falls back to **`lms`** on `PATH`. If you still get ENOENT, set **`LMS_PATH`** in `.env` to the output of **`which lms`** in Terminal (tilde is expanded). Cursor and other GUIs often start Node with a minimal **`PATH`**, so relying on **`PATH`** alone fails even when Terminal works.

**Docker Desktop on macOS:** The container is **Linux**. It **cannot** execute the **macOS** `lms` binary (wrong OS / format), and host paths like **`/Users/...`** are not visible inside the container unless you mount them — mounting still does not fix the Mach-O vs ELF issue. For **`lms load`**, **`lms get`**, etc., run the dashboard **on the host** (`make dev` / `npm start`). Docker can still use **`LM_BASE_URL`** for LM Studio’s **HTTP API**.

**Docker on a Linux host:** You can mount the directory that contains the **Linux** `lms` binary into the container and set **`LMS_PATH=/host-lms/lms`**:

```bash
export HOST_LMS_DIR="$HOME/.cache/lm-studio/bin"   # or wherever your Linux lms lives
make up-host-lms
# same as: docker compose -f docker-compose.yml -f docker-compose.host-lms.yml up --build -d
```

**Settings → Server config** lists **`resolvedLmsBinary`** so you can confirm what path the running server uses.

## Docker (default workflow)

Targets assume you run `make` from the repository root. **`make help`** lists every target and the variables you can override (`PORT`, `COMPOSE`, `SERVICE`).

Bring the stack up (builds if needed, runs in the background):

```bash
make up
```

Check that the API answers:

```bash
make health
```

Other common commands:

| Command | Purpose |
|--------|---------|
| `make logs` | Follow container logs |
| `make logs-once` | Last 200 lines, then exit |
| `make ps` | Compose status (ports, state) |
| `make restart` | Restart the dashboard service |
| `make rebuild` | No-cache image build and recreate container |
| `make stats` | One-shot CPU / memory for the container |
| `make stats-watch` | Live `docker stats` until you Ctrl+C |
| `make shell` | Interactive shell inside the container |
| `make exec CMD='…'` | Single command, e.g. `make exec CMD='ls -la /app/data'` |
| `make inspect` | Image, start time, OOM flag |
| `make config` | Resolved Compose YAML |
| `make down` | Stop containers; named volume for SQLite is kept |
| `make clean` | Same as `down` (volume kept) |
| `make clean-all` | Stops and **removes** volumes — destructive; prompts first |

Default URL: **`http://127.0.0.1:8787`** unless you changed `PORT` in `.env`. For health checks against another port: `make health PORT=9000`.

The Compose file runs the app read-only with a `tmpfs` `/tmp`, `no-new-privileges`, and a non-root user after the entrypoint adjusts ownership on the data volume. SQLite lives in a named volume (`lm_dash_data` in the shipped compose file).

### Docker and `lms`

The image is **Linux**. See **`spawn lms ENOENT`** above: on **macOS Docker**, run the server on the host for CLI features. On **Linux Docker**, optional **`docker-compose.host-lms.yml`** + **`make up-host-lms`** mount your host **`lms`** directory at **`/host-lms`**. The dashboard always reaches LM Studio’s **HTTP API** via **`LM_BASE_URL`** (e.g. `http://host.docker.internal:1234` on Docker Desktop).

## Local development (no Docker)

Install dependencies, typecheck, build client + server, run tests:

```bash
make install
make typecheck
make build-native
make test
```

Run API + Vite together (Vite proxies `/api` to the server; default server port **8787** must match `client/vite.config.ts` if you change it):

```bash
make dev
```

Production-style server on the host (after `make build-native`):

```bash
npm start
```

Open **http://127.0.0.1:8787** (or your chosen `PORT`). In **Settings**, store the same **`API_KEY`** you put in `.env` so the browser sends `X-API-Key` on mutating requests.

## Testing

From the repository root:

```bash
npm run typecheck   # TypeScript — server and client workspaces
npm test            # Vitest — server API/integration tests + client unit tests
```

- **Server tests** live under `server/test/` and use a disposable SQLite file from `server/test/setup-env.ts` (see `DB_PATH` there). They cover health, metrics chart aggregation, settings, analytics summary, and the models-directory delete allowlist.
- **Client tests** are minimal (`client/src/theme.test.ts`); the UI is primarily guarded by **`npm run typecheck -w client`**.
- **Manual QA** for power (system / CPU / GPU watts) and GPU fan units across platforms is noted in a comment at the top of `server/test/analytics-api.test.ts`.

## LAN binding and firewall

Whether the process listens on loopback only or on your configured `HOST` (often `0.0.0.0`) is controlled in the UI (**Settings → Local network**) and stored in **`server-prefs.json`**. After changing it, **restart** the Node process or `make restart` so the new bind address applies. macOS may ask you to allow incoming connections for Node the first time; use **System Settings → Network → Firewall** if you need to adjust that.

## Optional HTTP proxy

Set **`PROXY_ENABLED=true`** and **`PROXY_PORT`** in `.env`. Point clients at `http://<this-machine>:<PROXY_PORT>` instead of LM Studio’s port if you want completion traffic to pass through the dashboard so usage is written to SQLite.

## Makefile reference

Run **`make help`** for the full sorted list. Quick sanity check that `.env` exists: **`make env-check`**.
