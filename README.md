# LM Studio Dash

Local web dashboard for LM Studio on macOS: `lms` CLI control, SQLite metrics, optional LAN HTTP proxy for token usage.

## Prerequisites

- LM Studio installed; `lms` on your PATH (open LM Studio at least once).
- Node 20+.

## Setup

```bash
cp .env.example .env
# Set API_KEY — required for load/unload/downloads/server/chat-test from the UI.
npm install
npm run build
API_KEY=your-secret npm start
```

Then open `http://127.0.0.1:8787` (or your Mac’s LAN IP on port `PORT`). In **Settings**, paste the same API key so the browser sends `X-API-Key`.

Development:

```bash
npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:8787` — ensure the server dev port matches `client/vite.config.ts`.

## LAN and macOS firewall

The server listens on an address derived from **Settings → Local network** (saved as `server-prefs.json` beside the database): either all interfaces via the `HOST` environment variable (default `0.0.0.0`) or loopback-only (`127.0.0.1`). After changing the toggle, **restart** the Node process or Docker container so the bind takes effect. Allow incoming connections for Node in **System Settings → Network → Firewall** if prompted.

## Optional proxy

Set `PROXY_ENABLED=true` and `PROXY_PORT` (e.g. `8788`). Point API clients at `http://<this-mac>:8788` instead of LM Studio’s port so completions are logged to SQLite.

## Docker (recommended isolation)

Build and run with Compose (persists SQLite in a named volume):

```bash
cp .env.example .env
# Set API_KEY. For Docker Desktop (Mac/Windows), LM_BASE_URL defaults to host.docker.internal.
docker compose up --build -d
```

**Makefile** (same repo): `make help`, `make up`, `make down`, `make health`, `make stats`, `make logs`, `make inspect`, `make exec CMD='ls /app/data'`, etc.

Open `http://127.0.0.1:${PORT:-8787}`.

**Hardening in `docker-compose.yml`:** `read_only: true`, `tmpfs` for `/tmp`, `security_opt: no-new-privileges`, non-root runtime via `docker-entrypoint.sh` (starts as root only long enough to `chown` the data volume, then drops to user `dash`).

**Important — `lms` CLI:** The image is **Linux**. The `lms` binary bundled with **macOS** LM Studio cannot run inside this container. The app still reaches LM Studio’s **HTTP API** on the host via `LM_BASE_URL=http://host.docker.internal:1234`. For **full** `lms get` / `lms load` / etc., either run the dashboard **natively on the host**, or run LM Studio + `lms` on a **Linux** host and point `LM_BASE_URL` (and optionally mount a Linux `lms` into the image and set `LMS_PATH`).

## Environment

See [.env.example](.env.example).
