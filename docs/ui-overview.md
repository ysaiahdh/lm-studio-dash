# UI map

React Router is declared in `client/src/App.tsx`; chrome (nav, status, settings sheet) in `client/src/components/Layout.tsx`.

| Path | Page module | Primary data sources |
|------|--------------|----------------------|
| `/` | `pages/Overview.tsx` | `GET /api/overview/dashboard`, `GET /api/live/activity`, optional `lms ps` via API |
| `/models` | `pages/Models.tsx` | `GET /api/lms/ls`, `GET /api/lms/ps`, `GET /api/config`, HF routes, load/unload POSTs |
| `/chat` | `pages/Chat.tsx` | Same LMS reads; `POST /api/lm/chat-stream` (SSE-style body) |
| `/activity` | `pages/Activity.tsx` | `GET /api/analytics/*` |
| `/hardware` | `pages/Hardware.tsx` | `GET /api/metrics/hardware`, `GET /api/metrics/latest`, `GET /api/analytics/models` |
| `/downloads` | `pages/Downloads.tsx` | Wraps download panel; streams `GET /api/downloads/stream` |
| `/logs` | `pages/Logs.tsx` | `GET /api/dashboard/logs`, `GET /api/lms/logs/stream` |
| `/info` | `pages/Info.tsx` | `GET /api/meta`, `GET /api/config` |
| `/settings` | Redirect | To `/?settings=1` (settings open in sheet, not a dedicated route) |
| `/metrics` | Redirect | To `/hardware` |

**Settings** sheet (`pages/Settings.tsx`): network, proxy, LM token, telemetry, appearance, live preview, model defaults, API key persistence in `localStorage` (`client/src/lib/api.ts`).

**Status strip** uses `DashboardStripContext` → `GET /api/overview/dashboard` on the same visibility-aware polling schedule as runtime health (`client/src/lib/useVisibilityIntervalPoll.ts`).
