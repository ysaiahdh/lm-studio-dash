# LM Studio Dash

Single-machine dashboard around **LM Studio**: samples hardware and LM state into **SQLite**, shells out to **`lms`**, serves a **React** UI, and optionally fronts an **HTTP proxy** so completion traffic can be logged for analytics.

**Documentation:** [docs/README.md](docs/README.md) — architecture (UML-style Mermaid), use cases, HTTP API narrative, **OpenAPI 3** spec ([docs/openapi.yaml](docs/openapi.yaml)), configuration reference, UI route map. Manual QA checklist: [docs/BROWSER_QA.md](docs/BROWSER_QA.md).

## Requirements

- LM Studio with **`lms`** on this host (`~/.cache/lm-studio/bin/lms`, `~/.lmstudio/bin/lms`, or `PATH`; override with **`LMS_PATH`** in `.env`).
- **Node.js 20+**

## Quick start

```bash
cp .env.example .env
# Set API_KEY if you expose the service beyond trusted localhost/LAN; align LM_BASE_URL and PORT

make up          # install, build, start server in background, tail .lm-dash.log
# Ctrl+C stops only the tail; use make down to stop the server

make health      # curl /api/health (NET_PORT from Makefile / .env)

make down
```

Open `http://127.0.0.1:8787` (or your `PORT`). With **`API_KEY`** set, store the same value in **Settings** so the browser sends **`X-API-Key`**, unless you rely on trusted-loopback/LAN injection (see [docs/api.md](docs/api.md)).

### Development

```bash
make dev
```

Vite proxies `/api` to the backend ([`client/vite.config.ts`](client/vite.config.ts)); backend port must match `.env`.

### Production-style run

```bash
make install
make build-native
npm start
```

## Makefile highlights

`make help` lists all targets. Common: `make up`, `make up-start`, `make logs`, `make down`, `make restart`, `make dev`, `make health`. PID and log: **`.lm-dash.pid`**, **`.lm-dash.log`** (gitignored).

## Testing

```bash
make typecheck
make test
```

Server tests live under `server/test/`; client tests under `client/src/**/*.test.ts(x)`.

## Configuration, LAN, proxy, hardware

Env vars, `server-prefs.json`, Apple Silicon collectors (`macmon`, `powermetrics`), LAN bind, and the optional completion proxy are documented in **[docs/configuration.md](docs/configuration.md)** and **[docs/api.md](docs/api.md)** so this file stays short.
