# Use cases

Each row lists an **actor**, a **goal**, **touchpoints** (UI or API), and the **outcome** or persisted data.

```mermaid
flowchart TB
  subgraph Actors
    OP[Operator]
    AN[Analyst]
    IN[Integrator]
  end
  OP --> UC1[UC-1 Health]
  OP --> UC2[UC-2 Models]
  OP --> UC3[UC-3 Hub pull]
  OP --> UC6[UC-6 Logs]
  OP --> UC8[UC-8 API lockdown]
  OP --> UC9[UC-9 Telemetry prefs]
  AN --> UC4[UC-4 Analytics]
  AN --> UC5[UC-5 Hardware view]
  IN --> UC7[UC-7 Proxy path]
```

| ID | Actor | Goal | Touchpoints | Outcome |
|----|-------|------|---------------|---------|
| UC-1 | Operator | Confirm dashboard and LM Studio are reachable | `/`, `GET /api/health` | Latest sample time and LM HTTP probe status visible. |
| UC-2 | Operator | Inspect loaded models; run **`lms`** load/unload | `/models`, `GET/POST /api/lms/*` | Subprocess results; rows in **`events`**. |
| UC-3 | Operator | Pull a model from Hugging Face via **`lms get`** | Models → Pull, `GET /api/downloads/stream` | SSE stdout/stderr; **`download_finished`** style completion. |
| UC-4 | Analyst | Inspect completion throughput with filters | `/activity`, `GET /api/analytics/*` | Aggregates from **`completion_observations`**. |
| UC-5 | Analyst | Correlate hardware load with model activity | `/hardware`, `GET /api/metrics/hardware`, `GET /api/analytics/models` | Bucketed **`metric_samples`** joined in UI (optional **`modelKey`**). |
| UC-6 | Operator | Stream LM Studio logs | `/logs`, `GET /api/lms/logs/stream` | SSE **`stdout`** / **`stderr`** events. |
| UC-7 | Integrator | Forward OpenAI-compatible clients through an optional HTTP proxy | Optional proxy; clients use proxy base URL | Traffic reaches **`LM_BASE_URL`**; completion analytics come from **`lms log stream`** ingest and dashboard chat, not from the proxy path. |
| UC-8 | Operator | Require credentials on untrusted networks | `.env` **`API_KEY`**, **`REQUIRE_API_KEY_FOR_READS=true`**, Settings in UI | **`X-API-Key`** or **`Authorization: Bearer`** on guarded routes. |
| UC-9 | Operator | Tune sampling without editing **`.env`** | Settings → Telemetry, `POST /api/settings/telemetry` | Updates **`server-prefs.json`**; sampler reads effective config. |

## Preconditions (UC-2–UC-6)

- **`lms`** on PATH or **`LMS_PATH`** (see [configuration.md](configuration.md)).
- LM Studio HTTP API reachable when routes call LM (sampler, chat proxy, health-adjacent fields).

## UC-7 detail

When **`PROXY_ENABLED`** is on, the in-process listener (**`PROXY_PORT`**) forwards HTTP to **`LM_BASE_URL`** (with optional request rewrite for streaming usage). It does **not** persist completions. For analytics with LM Link or direct LM use, enable telemetry **`lms log stream`** ingest (see [configuration.md](configuration.md)); Activity filter **LM diagnostics log** isolates those rows.
