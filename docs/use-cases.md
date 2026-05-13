# Use cases

Each row: **actor**, **goal**, **touchpoints** (UI or API), **outcome** or persistence.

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
| UC-7 | Integrator | Record client completions for analytics | Optional proxy; clients use proxy base URL | Rows in **`completion_observations`**; sampler unchanged. |
| UC-8 | Operator | Require credentials on untrusted networks | `.env` **`API_KEY`**, **`REQUIRE_API_KEY_FOR_READS=true`**, Settings in UI | **`X-API-Key`** or **`Authorization: Bearer`** on guarded routes. |
| UC-9 | Operator | Tune sampling without editing **`.env`** | Settings → Telemetry, `POST /api/settings/telemetry` | Updates **`server-prefs.json`**; sampler reads effective config. |

## Preconditions (UC-2–UC-6)

- **`lms`** on PATH or **`LMS_PATH`** (see [configuration.md](configuration.md)).
- LM Studio HTTP API reachable when routes call LM (sampler, chat proxy, health-adjacent fields).

## UC-7 detail

Traffic must reach the in-process proxy listener (**`PROXY_ENABLED`**, **`PROXY_PORT`**). The proxy forwards to **`LM_BASE_URL`** and records completions. Clients that call LM Studio directly bypass this dashboard unless they target the proxy URL.
