# UI overview

The SPA uses **React Router** in `client/src/App.tsx`. Shell chrome (navigation, status strip, settings sheet) is implemented in `client/src/components/Layout.tsx`.

## Routes and data

| Path | Page component | Primary APIs |
|------|----------------|--------------|
| `/` | `pages/Overview.tsx` | `GET /api/overview/dashboard`, `GET /api/live/activity`, LMS-related endpoints |
| `/models` | `pages/Models.tsx` | `GET /api/lms/ls`, `GET /api/lms/ps`, `GET /api/config`, Hugging Face helpers, load/unload `POST` routes |
| `/chat` | `pages/Chat.tsx` | LMS reads; `POST /api/lm/chat-stream` (streamed response body) |
| `/activity` | `pages/Activity.tsx` | `GET /api/analytics/*` |
| `/hardware` | `pages/Hardware.tsx` | `GET /api/metrics/hardware`, `GET /api/metrics/latest`, `GET /api/analytics/models` |
| `/downloads` | `pages/Downloads.tsx` | `GET /api/downloads/stream` (SSE) |
| `/logs` | `pages/Logs.tsx` | `GET /api/dashboard/logs`, `GET /api/lms/logs/stream` |
| `/info` | `pages/Info.tsx` | `GET /api/meta`, `GET /api/config` |
| `/settings` | Redirect | Navigates to `/?settings=1` — settings open in a sheet, not a standalone route |
| `/metrics` | Redirect | Navigates to `/hardware` |

**Settings** (`pages/Settings.tsx`): bind address, optional proxy, LM token, telemetry, appearance, live preview redaction, default `lms load` options, and browser-stored API key (`localStorage`; see `client/src/lib/api.ts`).

**Status strip** uses `DashboardStripContext` and polls `GET /api/overview/dashboard` on the same visibility-aware interval as other health polling (`client/src/lib/useVisibilityIntervalPoll.ts`).

## Screenshots

Preview images and the Playwright commands to refresh them are documented in the [GUI screenshots](README.md#gui-screenshots) section of the documentation index.
