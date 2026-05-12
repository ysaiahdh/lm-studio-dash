# Manual browser QA (LM Studio Dash)

Run **`make dev`** (or **`make up`** and open the printed URL). Use a browser with devtools open (console + network). Complete in order.

## Smoke

1. Open `/` — Overview loads without console errors.
2. Bottom bar shows **Sample**, **Bind**, LM pill, truncated LM URL, **Proxy**, **Sampler**; no red network errors for `/api/health` and `/api/config`.
3. Expand bottom **LMS** — if reads require a key, expect a clear error until Settings API key is set.

## Overview

4. **Runtime** card: LM REST pill matches expectation; bind and proxy text match Settings / `.env`.
5. Expand **LMS process status** — text or error appears; no uncaught exceptions.
6. **Show raw loaded models** — JSON or error; collapse again.

## Navigation

7. Visit **Models**, **Activity**, **Hardware**, **Logs**, **Info**, **Settings** — each route renders; theme toggle still works.
8. Resize window to **~400px** width — primary nav remains usable (icons + scroll if needed).

## Activity

9. Change **Window**; summary numbers refresh.
10. Open **Pick models**; toggle a checkbox; confirm requests include `models=` query param (network tab).
11. **Save preset** — name it; chip appears; **×** removes it.

## Settings

12. **Interface** — switch density; reload page — spacing changes (cozy vs compact).
13. **API key** — save key; protected calls succeed (e.g. LMS drawer, lms ps).

## Hardware

14. Charts render for default window; tooltips show **—** where power is null if applicable.

## Logs

15. Start stream — events or empty state; stop without freezing tab.

Record browser version, OS, and any failures with screenshot or HAR if filing an issue.
