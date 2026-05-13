# LM Studio Dash — documentation

Operator and contributor guide. Each page has a single focus; cross-links replace duplicated prose.

## Index

| Document | Purpose |
|----------|---------|
| [architecture.md](architecture.md) | Runtime layout, request flow, persistence sketch (Mermaid). |
| [use-cases.md](use-cases.md) | Who does what, which UI routes or APIs are involved, and side effects. |
| [ui-overview.md](ui-overview.md) | React routes, data sources, **screenshots** per screen. |
| [configuration.md](configuration.md) | `.env`, `server-prefs.json`, collectors, Makefile process control. |
| [api.md](api.md) | HTTP conventions, authentication, errors, SSE; narrative around the spec. |
| [openapi.yaml](openapi.yaml) | OpenAPI 3 machine-readable surface for `/api/*`. |
| [BROWSER_QA.md](BROWSER_QA.md) | Ordered manual checklist for UI regression passes. |

## GUI screenshots

Captured from a running build (default **http://127.0.0.1:8787**). Paths are relative to this `docs/` folder.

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

**Regenerating** (after `make build-native && npm start`, or any server serving the built SPA on your `PORT`):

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

## Maintenance

When you add or change an HTTP route, update **[openapi.yaml](openapi.yaml)** and, if behavior (auth, streaming, side effects) changes, the short notes in **[api.md](api.md)**.

## Governance

Contributing, security reporting, and community standards live in the repository root: [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md), and [LICENSE](../LICENSE) (MIT). Automated checks use [pre-commit](https://pre-commit.com/) and [GitHub Actions](../.github/workflows/ci.yml) (see **Contributing** for local setup).
