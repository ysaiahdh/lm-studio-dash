# UI overview

The SPA uses **React Router** in `client/src/App.tsx`. Chrome (navigation, status strip, settings sheet) lives in `client/src/components/Layout.tsx`.

## Routes and data

| Path | Page | Primary APIs |
|------|------|----------------|
| `/` | `pages/Overview.tsx` | `GET /api/overview/dashboard`, `GET /api/live/activity`, LMS state via API |
| `/models` | `pages/Models.tsx` | `GET /api/lms/ls`, `GET /api/lms/ps`, `GET /api/config`, HF helpers, load/unload `POST`s |
| `/chat` | `pages/Chat.tsx` | LMS reads; `POST /api/lm/chat-stream` (streamed body) |
| `/activity` | `pages/Activity.tsx` | `GET /api/analytics/*` |
| `/hardware` | `pages/Hardware.tsx` | `GET /api/metrics/hardware`, `GET /api/metrics/latest`, `GET /api/analytics/models` |
| `/downloads` | `pages/Downloads.tsx` | `GET /api/downloads/stream` (SSE) |
| `/logs` | `pages/Logs.tsx` | `GET /api/dashboard/logs`, `GET /api/lms/logs/stream` |
| `/info` | `pages/Info.tsx` | `GET /api/meta`, `GET /api/config` |
| `/settings` | Redirect | To `/?settings=1` — settings open in a sheet, not a dedicated path |
| `/metrics` | Redirect | To `/hardware` |

**Settings** (`pages/Settings.tsx`): network bind, optional proxy, LM token, telemetry, appearance, live preview redaction, default `lms load` options, and browser API key storage (`localStorage`, see `client/src/lib/api.ts`).

**Status strip** uses `DashboardStripContext` and polls `GET /api/overview/dashboard` on the same visibility-aware cadence as other health polling (`client/src/lib/useVisibilityIntervalPoll.ts`).

## Screenshots

![Overview](images/overview.png)

![Models](images/models.png)

![Chat](images/chat.png)

![Activity](images/activity.png)

![Hardware](images/hardware.png)

![Downloads](images/downloads.png)

![Logs](images/logs.png)

![Info](images/info.png)

![Settings](images/settings.png)
