# Architecture

## Overview

LM Studio Dash is a **Node.js** service built with **Fastify** that:

1. Serves the built **React** SPA from **`client/dist`** when present.
2. Exposes **REST + SSE** under **`/api/*`**.
3. Persists time-series and completion telemetry in **SQLite** (`better-sqlite3`).
4. Samples host and LM Studio state on a timer; optionally merges **Apple Silicon** metrics via subprocesses or HTTP (`macmon`, `powermetrics`).
5. Optionally runs an **HTTP proxy** in-process for OpenAI-compatible HTTP (forwarding and optional request rewrite). Completion analytics are ingested from **`lms log stream`** and dashboard chat paths, not from the proxy alone.

The LM Studio application (GUI and local HTTP API) runs **outside** this process. The dashboard calls **`LM_BASE_URL`** (default **`http://127.0.0.1:1234`**) and invokes **`lms`** as a subprocess.

## High-level structure

```mermaid
flowchart LR
  subgraph clients
    Browser[Browser SPA]
    CLI[curl / scripts]
    ExtClients[Apps via optional proxy]
  end
  subgraph dash [lm-dash Node process]
    Fastify[Fastify HTTP]
    Sampler[metricsSampler]
    Proxy[proxyRuntime]
    LMS[lmsRunner]
  end
  subgraph local [Same machine]
    LMHTTP[LM Studio HTTP API]
    LMCLI[lms binary]
    SQLite[(SQLite DB)]
  end
  Browser --> Fastify
  CLI --> Fastify
  ExtClients --> Proxy
  Proxy --> LMHTTP
  Fastify --> Sampler
  Fastify --> LMS
  Sampler --> LMHTTP
  Sampler --> LMCLI
  Sampler --> SQLite
  LMS --> LMCLI
  Fastify --> SQLite
```

## Request lifecycle (API)

```mermaid
sequenceDiagram
  participant C as Client
  participant F as Fastify
  participant H as onRequest hook
  participant A as auth assert*
  participant R as Route handler
  C->>F: HTTP /api/...
  F->>H: maybeInjectTrustedLocalApiKey
  Note over H: Loopback / trusted LAN only; never if X-Forwarded-For
  F->>A: assertReadAuth / assertWriteAuth / none
  A-->>F: 401 Unauthorized or continue
  F->>R: handler
  R-->>C: JSON or SSE stream
```

- **`/api/health`** and **`GET /api/settings/appearance`** skip read/write guards (see [api.md](api.md)).
- Other documented routes use **`assertReadAuth`** / **`assertWriteAuth`** as implemented in source.

## Persistence (conceptual)

```mermaid
erDiagram
  METRIC_SAMPLES ||--o{ COMPLETION_OBSERVATIONS : "time-aligned usage"
  METRIC_SAMPLES {
    int id PK
    int ts
    real cpu_percent
    blob active_models_json
  }
  COMPLETION_OBSERVATIONS {
    int id PK
    int ts
    text model
    int prompt_tokens
    int completion_tokens
    real tps
  }
  EVENTS {
    int id PK
    int ts
    text type
    text payload
  }
  ROLLUPS_DAILY {
    text day PK
    int completion_count
  }
```

Exact columns are defined in **`server/src/db/`** migrations; the diagram names tables the UI and analytics code assume.

## Build and delivery

- **Development:** Vite dev server proxies **`/api`** to the Fastify port (`client/vite.config.ts`).
- **Production:** **`npm run build`** emits static assets into **`client/dist`**; Fastify registers **`@fastify/static`** so non-API `GET`s return files or **`index.html`** for SPA routing.

## Source map

| Area | Path |
|------|------|
| HTTP bootstrap, static files, shutdown | `server/src/index.ts` |
| Route registration | `server/src/routes/api.ts`, `server/src/analyticsApi.ts` |
| Auth | `server/src/auth.ts` |
| Env schema | `server/src/env.ts` |
| Sampler loop | `server/src/metricsSampler.ts` |
| SQLite | `server/src/db/` |
