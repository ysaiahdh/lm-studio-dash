# Documentation

Operator and contributor reference for LM Studio Dash. Each page has a single topic; cross-links avoid repeating the same material.

## Contents

| Document | Description |
|----------|-------------|
| [architecture.md](architecture.md) | Process layout, request flow, persistence (Mermaid diagrams). |
| [use-cases.md](use-cases.md) | Actors, goals, UI routes or APIs involved, and side effects. |
| [ui-overview.md](ui-overview.md) | React routes, data sources, and how each screen talks to the API. |
| [configuration.md](configuration.md) | Environment variables, `server-prefs.json`, collectors, Makefile. |
| [api.md](api.md) | HTTP conventions, authentication, errors, SSE; narrative around the spec. |
| [openapi.yaml](openapi.yaml) | OpenAPI 3 description of `/api/*` for tooling and contract checks. |
| [manual-ui-qa.md](manual-ui-qa.md) | Ordered manual checklist for UI regression passes. |

## GUI screenshots

Assets live under [`docs/images/`](images/). They assume a running server at **http://127.0.0.1:8787** (or your configured `PORT`).

| Screen | File |
|--------|------|
| Overview | [images/overview.png](images/overview.png) |
| Models | [images/models.png](images/models.png) |
| Chat | [images/chat.png](images/chat.png) |
| Activity | [images/activity.png](images/activity.png) |
| Hardware | [images/hardware.png](images/hardware.png) |
| Downloads | [images/downloads.png](images/downloads.png) |
| Logs | [images/logs.png](images/logs.png) |
| Info | [images/info.png](images/info.png) |
| Settings (sheet) | [images/settings.png](images/settings.png) |

### Regenerating screenshots

After **`make build-native && npm start`** (or any server serving the built SPA on your port):

```bash
npx -y playwright@1.50.1 install chromium   # once per machine / Playwright version
BASE=http://127.0.0.1:8787
PW='npx -y playwright@1.50.1 screenshot --device "Desktop Chrome" --wait-for-timeout 5000 --timeout 60000'
$PW "$BASE/" docs/images/overview.png
$PW "$BASE/models" docs/images/models.png
$PW "$BASE/chat" docs/images/chat.png
$PW "$BASE/activity" docs/images/activity.png
$PW "$BASE/hardware" docs/images/hardware.png
$PW "$BASE/downloads" docs/images/downloads.png
$PW "$BASE/logs" docs/images/logs.png
$PW "$BASE/info" docs/images/info.png
$PW "$BASE/?settings=1" docs/images/settings.png
```

## Maintaining docs

When you add or change an HTTP route, update **[openapi.yaml](openapi.yaml)**. If behavior changes (authentication, streaming, side effects, error shapes), update **[api.md](api.md)** as well.

## Community and license

Contributing, security reporting, and community standards: [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md), [LICENSE](../LICENSE) (MIT).

Local checks use [pre-commit](https://pre-commit.com/) and [GitHub Actions](../.github/workflows/ci.yml); see **Contributing** for setup.
