# LM Studio Dash — documentation

Single entry for operators and contributors. Each file has one job; cross-links replace duplicated prose.

| Document | Contents |
|----------|----------|
| [architecture.md](architecture.md) | Runtime components, data flow, diagrams (Mermaid). |
| [use-cases.md](use-cases.md) | Actors, goals, and system responses; maps to UI and API. |
| [api.md](api.md) | HTTP conventions, authentication, errors, streaming; points to the machine-readable spec. |
| [openapi.yaml](openapi.yaml) | OpenAPI 3.0 description of `/api/*` routes (sync with `server/src/routes/api.ts` and `server/src/analyticsApi.ts`). |
| [configuration.md](configuration.md) | Environment variables, `server-prefs.json`, collectors, Makefile. |
| [ui-overview.md](ui-overview.md) | React routes and what each screen consumes. |
| [BROWSER_QA.md](BROWSER_QA.md) | Manual UI checklist (unchanged location). |

When you add or change a route, update **openapi.yaml** and the short note in **api.md** if behavior (auth, streaming, side effects) changes.
