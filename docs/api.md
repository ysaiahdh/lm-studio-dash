# HTTP API

Authoritative route registration lives in:

- **`server/src/routes/api.ts`**
- **`server/src/analyticsApi.ts`**

**[openapi.yaml](openapi.yaml)** mirrors that surface for codegen, Postman, and contract tests. If spec and code disagree, **treat the TypeScript handlers as authoritative** and update **openapi.yaml** to match.

## Base URL

- **Production-style** (static + API on one port): same origin as the UI.
- **Development**: Vite proxies **`/api`** to the backend port from **`.env`** / **`client/vite.config.ts`**.

Non-streaming JSON responses use **`Content-Type: application/json`** unless noted.

## Authentication

Two switches in **`server/src/env.ts`**:

| Variable | Effect |
|----------|--------|
| **`API_KEY`** (non-empty) | Enables **`assertWriteAuth`**: mutating routes need a matching key. |
| **`REQUIRE_API_KEY_FOR_READS=true`** | Enables **`assertReadAuth`** on routes that call it. |

Clients may send the secret as:

- Header **`X-API-Key: <value>`**, or
- Header **`Authorization: Bearer <value>`**

### Trusted local injection

For **`/api`** only, **`maybeInjectTrustedLocalApiKey`** (`server/src/auth.ts`) may set **`X-API-Key`** from the server’s configured key when the client sent none, **only if**:

- **`API_KEY`** is set, and
- **`X-Forwarded-For`** is absent, and
- the TCP peer is loopback, or (when **`LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY=true`**) a private/LAN address.

Do **not** expose this server on the public Internet without TLS and a reverse proxy that sets **`X-Forwarded-For`** when you rely on that gate.

### Routes without read/write guards

| Method | Path | Notes |
|--------|------|--------|
| `GET` | `/api/health` | Liveness; no auth. |
| `GET` | `/api/settings/appearance` | **`{ themeMode }`** for first paint; no auth. |

All other operations in OpenAPI use **`assertReadAuth`** and/or **`assertWriteAuth`** as marked per operation.

## Errors

The Fastify error handler (`server/src/index.ts`) returns JSON shaped like:

```json
{ "error": "<message>" }
```

Typical status codes: **`401`** missing/bad API key, **`400`** validation failures (some handlers return nested detail — inspect the response body), **`500`** unhandled server errors, or upstream status for certain LM proxy paths.

## Server-Sent Events (SSE)

These endpoints return **`text/event-stream`**:

| Method | Path | Events (representative) |
|--------|------|-------------------------|
| `GET` | `/api/downloads/stream` | `start`, `stdout`, `stderr`, `done`, `error` |
| `GET` | `/api/lms/logs/stream` | `stdout`, `stderr` with `{ "line": "…" }` |
| `POST` | `/api/lm/chat-stream` | Stream from LM Studio (dashboard forwards bytes; transcript snapshots when `conversation_id` is set) |

Download and log streams use **`event:`** + **`data:`** frames. The chat stream follows the upstream LM Studio / OpenAI-style chunked JSON convention.

## CORS

Configured in **`server/src/index.ts`** from **`CORS_ORIGIN`** (comma-separated list or **`*`**).

## Version metadata

**`GET /api/meta`** returns server package version, Node version, and **`process.platform`** (subject to read auth when **`REQUIRE_API_KEY_FOR_READS`** is on).
