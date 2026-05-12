# Use cases

Each row: primary actor, goal, main touchpoints (UI route or API), persistence or side effects.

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
|----|-------|------|-------------|---------|
| UC-1 | Operator | Confirm dashboard and LM Studio are reachable | `/` (Overview), `GET /api/health` | Latest sample timestamp and LM HTTP probe status shown. |
| UC-2 | Operator | Inspect loaded models and run `lms` load/unload | `/models`, `GET/POST /api/lms/*` | Subprocess exit codes; events in `events`. |
| UC-3 | Operator | Pull a model from Hugging Face via `lms get` | Models → Pull, `GET /api/downloads/stream` (SSE) | Streamed stdout/stderr events; `download_finished` event. |
| UC-4 | Analyst | View completion throughput and filters | `/activity`, `GET /api/analytics/*` | Read-only aggregates from `completion_observations`. |
| UC-5 | Analyst | Correlate hardware with model activity | `/hardware`, `GET /api/metrics/hardware`, `GET /api/analytics/models` | Bucketed `metric_samples` joined in UI with optional `modelKey`. |
| UC-6 | Operator | Stream LM Studio logs | `/logs`, `GET /api/lms/logs/stream` | SSE `stdout` / `stderr` events. |
| UC-7 | Integrator | Record client completions for analytics | Optional proxy + clients pointed at proxy port | Rows in `completion_observations`; sampler unchanged. |
| UC-8 | Operator | Lock down reads on untrusted networks | `.env` `API_KEY`, `REQUIRE_API_KEY_FOR_READS=true`, browser Settings | `X-API-Key` or `Authorization: Bearer` required on guarded routes. |
| UC-9 | Operator | Tune sampling without redeploying env | Settings → Telemetry, `POST /api/settings/telemetry` | Patches `server-prefs.json`; sampler reads effective config. |

## Preconditions common to UC-2–UC-6

- **`lms`** resolvable (see [configuration.md](configuration.md) `LMS_PATH`).
- LM Studio HTTP API up if routes call LM (sampler, chat proxy, health-derived fields).

## Extension: UC-7 detail

Traffic must hit the in-process proxy listener (`PROXY_ENABLED`, `PROXY_PORT`). The proxy forwards to `LM_BASE_URL` and records completions; direct LM Studio calls from clients bypass this dashboard unless they go through the proxy URL.
