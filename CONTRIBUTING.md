# Contributing to LM Studio Dash

Thank you for taking the time to contribute. This document explains how to set up a development environment, what we expect from pull requests, and where to get help.

## Code of conduct

All contributors are expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Be respectful, assume good intent, and keep discussion focused on improving the project.

## Security

Please do **not** open public issues for security vulnerabilities. See [SECURITY.md](SECURITY.md) for how to report them responsibly.

## What to contribute

- **Bug fixes** with a clear description and, when possible, a minimal way to reproduce the issue.
- **Documentation** improvements (README, `docs/`, OpenAPI, in-app copy).
- **Tests** that cover untested or fragile paths.
- **Features** are welcome; for larger changes, opening an issue first helps align on scope and avoid duplicate work.

LM Studio Dash is an **unofficial** companion around LM Studio. Changes should remain compatible with typical `lms` and LM Studio HTTP behavior; avoid hard-coding behavior that only works on a single LM Studio build unless clearly gated or documented.

## Development setup

1. **Prerequisites:** Node.js **20+** (22 LTS recommended), LM Studio with **`lms`** available on the host when exercising CLI paths.
2. Clone the repository and install dependencies:

   ```bash
   cp .env.example .env
   npm ci
   ```

3. **Run in development** (Vite + Fastify):

   ```bash
   make dev
   ```

   Or build and run a production-style server:

   ```bash
   make install
   make build-native
   npm start
   ```

4. **Quality gates** (align with CI before you open a PR):

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

   If you use pre-commit locally, also run **`make lint`**. Fix failures in the workspaces you changed (`server/`, `client/`).

## Pre-commit (recommended)

[pre-commit](https://pre-commit.com/) runs file hygiene checks (trailing whitespace, YAML/JSON, merge conflicts, large files, private keys) and **`npm run typecheck`** on each commit after you install the git hook.

```bash
python3 -m pip install --user pre-commit   # or: brew install pre-commit
cd /path/to/lm-studio-dash
npm ci
pre-commit install          # installs .git/hooks/pre-commit
make lint                   # same as: pre-commit run --all-files
```

GitHub Actions runs the same hooks in the **Lint (pre-commit)** job (see `.github/workflows/ci.yml`). You can also enable **[pre-commit.ci](https://pre-commit.ci)** on the repository for autofix PRs and scheduled hook updates.

## Project layout

| Path | Role |
|------|------|
| `client/` | React (Vite) SPA |
| `server/` | Fastify API, sampler, SQLite, optional proxy |
| `docs/` | Operator and contributor documentation, OpenAPI spec |
| `Makefile` | Install, build, run, health, logs |

When you change HTTP routes or request/response shapes, update **`docs/openapi.yaml`** and the narrative in **`docs/api.md`** when behavior (auth, streaming, errors) changes.

## Pull requests

1. **One logical change per PR** when practical (easier review and bisect).
2. **Describe the change** in the PR body: what problem it solves, how you tested it, and any follow-ups.
3. **UI changes:** mention what you verified (browser, light/dark) and attach screenshots if the layout changed meaningfully.
4. **Tests:** add or adjust tests for new behavior or regressions you fix.
5. **No unrelated refactors** in the same PR as a feature or bugfix unless necessary for the change.

Commit messages in [Conventional Commits](https://www.conventionalcommits.org/) style (`fix:`, `feat:`, `docs:`, `chore:`) are appreciated but not strictly required.

## Questions

Open a GitHub **issue** (or **Discussion**, if enabled for this repository) for general questions. For LM Studio itself, see [lmstudio.ai](https://lmstudio.ai/).
