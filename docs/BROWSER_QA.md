# Manual browser QA (LM Studio Dash)

Run **`make dev`** or serve a production build (**`make up`** / **`npm start`**) and open the printed URL. Keep devtools open (**Console** + **Network**). Work through the steps in order.

Reference screenshots for expected chrome: **[images/](images/)** (see [Documentation index](README.md#gui-screenshots)).

## Smoke

1. Open **`/`** — Overview renders without console errors.
2. Bottom bar shows **Sample**, **Bind**, LM pill, truncated LM URL, **Proxy**, **Sampler**; no failed **`/api/health`** or **`/api/config`** requests.
3. Expand bottom **LMS** — if reads require a key, expect a clear message until the API key is saved in Settings.

## Overview

4. **Runtime** card: LM REST pill matches expectation; bind and proxy copy matches Settings / **`.env`**.
5. Expand **LMS process status** — content or a readable error; no uncaught exceptions.
6. **Show raw loaded models** — JSON or error; collapse again.

## Navigation

7. Visit **Models**, **Chat**, **Activity**, **Hardware**, **Downloads**, **Logs**, **Info**, **Settings** — each view renders; theme toggle still works.
8. Resize to **~400px** width — primary nav stays usable (icons + scroll as needed).

## Activity

9. Change **Window**; summary figures refresh.
10. Open **Pick models**; toggle a model; confirm requests carry the **`models=`** query param (Network tab).
11. **Save preset** — name it; chip appears; **×** removes it.

## Settings

12. **Interface** — switch density; reload — spacing reflects **cozy** vs **compact**.
13. **API key** — save key; protected calls succeed (e.g. LMS drawer, **`lms ps`**).

## Hardware

14. Charts render for the default window; tooltips show **—** where power fields are null when applicable.

## Logs

15. Start stream — events or empty state; stop without freezing the tab.

## Reporting issues

Note browser version, OS, and failing step. Attach a screenshot or HAR when useful.
