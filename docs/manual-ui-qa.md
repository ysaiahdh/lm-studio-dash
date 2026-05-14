# Manual UI QA

Use this checklist before a release or after substantial UI changes. Run **`make dev`** or a production build (**`make up`** / **`npm start`**) and open the app URL. Keep **Console** and **Network** open in devtools. Complete the sections in order.

**Expected chrome:** screenshot references live under [`docs/images/`](images/); paths and regeneration commands are in the [documentation index](README.md#gui-screenshots).

## Smoke

1. Open **`/`** — Overview loads with no console errors.
2. The bottom status area shows **Sample**, **Bind**, LM status, truncated LM URL, **Proxy**, **Sampler**; **`/api/health`** and **`/api/config`** succeed.
3. Expand the bottom **LMS** section — if reads require authentication, the empty state explains that until an API key is saved in Settings.

## Overview

4. **Runtime** card: LM REST status, bind address, and proxy state match Settings and **`.env`**.
5. Expand **LMS process status** — either data or a clear error; no uncaught exceptions.
6. **Show raw loaded models** — JSON or error; collapse when done.

## Navigation

7. Open **Models**, **Chat**, **Activity**, **Hardware**, **Downloads**, **Logs**, **Info**, and **Settings** — each view renders; theme toggle still works.
8. Resize to about **400px** width — primary navigation remains usable (icons and scroll as needed).

## Activity

9. Change the **Window** control — summary numbers refresh.
10. Open **Pick models**, toggle a model, confirm **`models=`** appears on analytics requests in the Network tab.
11. **Save preset** — name it, confirm the chip appears, remove it with **×**.

## Settings

12. **Interface** — switch density; reload — layout matches **cozy** vs **compact**.
13. **API key** — save the key; protected calls succeed (for example LMS drawer, **`lms ps`**).

## Hardware

14. Charts render for the default window; tooltips show **—** where power metrics are unavailable.

## Logs

15. Start the stream — events or an explicit empty state; stop without freezing the tab.

## Reporting issues

Include browser version, OS, and the failing step number. Attach a screenshot or HAR when it helps reproduce the problem.
