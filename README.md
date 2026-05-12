# LM Studio Dash

Small web dashboard that sits next to LM Studio: health and hardware samples in SQLite, model inventory and load/unload via the `lms` CLI, optional HTTP proxy so you can count completion tokens from other machines, and a React UI (including a LAN bind toggle persisted on disk).

## Requirements

- **LM Studio** on the machine you care about; `lms` available on `PATH` after you have opened LM Studio at least once.
- **Node.js 20+** for local development or for building the static client the server can serve.
- **Docker** (optional) if you want the Compose workflow below.

## Configuration

Copy the example env file and set at least **`API_KEY`** (mutations from the UI require the same value as the `X-API-Key` header):

```bash
cp .env.example .env
```

All variables are documented in [.env.example](.env.example). The server also reads **`server-prefs.json`** next to the database for “serve on LAN” and theme defaults.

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

The image is **Linux**. The `lms` binary that ships with **macOS** LM Studio does not run inside this container. The dashboard still talks to LM Studio’s **HTTP API** using `LM_BASE_URL` (for Docker Desktop on Mac, `http://host.docker.internal:1234` is the usual value). For **`lms get`**, **`lms load`**, and similar CLI flows from inside the container you need a **Linux** LM Studio/`lms` setup or run the Node server **on the host** instead of Docker.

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

## LAN binding and firewall

Whether the process listens on loopback only or on your configured `HOST` (often `0.0.0.0`) is controlled in the UI (**Settings → Local network**) and stored in **`server-prefs.json`**. After changing it, **restart** the Node process or `make restart` so the new bind address applies. macOS may ask you to allow incoming connections for Node the first time; use **System Settings → Network → Firewall** if you need to adjust that.

## Optional HTTP proxy

Set **`PROXY_ENABLED=true`** and **`PROXY_PORT`** in `.env`. Point clients at `http://<this-machine>:<PROXY_PORT>` instead of LM Studio’s port if you want completion traffic to pass through the dashboard so usage is written to SQLite.

## Makefile reference

Run **`make help`** for the full sorted list. Quick sanity check that `.env` exists: **`make env-check`**.
