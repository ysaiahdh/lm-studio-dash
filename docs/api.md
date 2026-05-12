# HTTP API

Ground truth for path names, query shapes, and Zod bodies is the Fastify registration in:

- `server/src/routes/api.ts`
- `server/src/analyticsApi.ts`

The [openapi.yaml](openapi.yaml) file mirrors that surface for tools (codegen, Postman import, contract tests). If they disagree, **the TypeScript sources win** until the spec is corrected.

## Base URL and transport

- Same origin as the UI when using the production layout (static + API on one port).
- Development: Vite dev server proxies `/api` to the backend port from `.env` / `vite.config.ts`.

All non-streaming JSON endpoints use **`Content-Type: application/json`** on responses unless noted.

## Authentication

Two independent switches in `server/src/env.ts`:

| Variable | Effect |
|----------|--------|
| `API_KEY` (non-empty) | Enables **`assertWriteAuth`**: mutating routes require a matching key. |
| `REQUIRE_API_KEY_FOR_READS=true` | Enables **`assertReadAuth`**: read routes that call it require a matching key. |

Clients may send the key as:

- Header **`X-API-Key: <value>`**, or  
- Header **`Authorization: Bearer <value>`**

### Trusted local injection

For `/api` routes only, hook **`maybeInjectTrustedLocalApiKey`** (`server/src/auth.ts`) may set `X-API-Key` from the server’s `API_KEY` when the client sent none, **only if**:

- `API_KEY` is configured, and  
- **`X-Forwarded-For`** is absent, and  
- TCP peer is loopback, or (if `LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY=true`) a private/LAN address.

So: **do not** put this server on the public Internet without TLS and a reverse proxy that sets `X-Forwarded-For` if you rely on that gate.

### Routes without read/write guards

| Method | Path | Notes |
|--------|------|--------|
| `GET` | `/api/health` | No auth; used for liveness. |
| `GET` | `/api/settings/appearance` | No auth; returns `{ themeMode }` for first paint. |

All other routes in the OpenAPI document use **`assertReadAuth`** and/or **`assertWriteAuth`** as marked per operation.

## Errors

The Fastify error handler (`server/src/index.ts`) responds with JSON:

```json
{ "error": "<message>" }
```

HTTP status is **`401`** for bad/missing API key, **`400`** for validation failures (often `{ "error": { … zod flatten … } }` — check the handler), **`500`** for unclassified server errors, or the upstream status for some LM proxy paths.

## Server-Sent Events (SSE)

These endpoints return **`text/event-stream`**:

| Method | Path | Events (representative) |
|--------|------|-------------------------|
| `GET` | `/api/downloads/stream` | `start`, `stdout`, `stderr`, `done`, `error` |
| `GET` | `/api/lms/logs/stream` | `stdout`, `stderr` with `{ "line": "…" }` |
| `POST` | `/api/lm/chat-stream` | Proxied LM Studio stream (client parses `data:` lines) |

Download and log streams use **`event:`** + **`data:`** frames. The chat stream follows the upstream LM Studio / OpenAI-style chunked JSON convention.

## CORS

Configured in `server/src/index.ts` from **`CORS_ORIGIN`** (comma-separated list or `*`).

## Version metadata

`GET /api/meta` returns server package version, Node version, and `process.platform` (requires read auth when `REQUIRE_API_KEY_FOR_READS` is on).
