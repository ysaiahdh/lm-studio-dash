# LM Studio Dash — host (Node.js) workflow

SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c

# Dashboard TCP port for health / preflight (must match what `node dist` binds).
# If you did not set PORT on the make command line or in the environment, we read
# root `.env` the same way the server does (see server `dotenv` paths).
PORT ?= 8787
# When PORT is only from this Makefile (`?=` → origin "file"), read root .env like the server does.
ifeq ($(filter command line environment,$(origin PORT)),)
NET_PORT := $(shell cd "$(CURDIR)/server" && node -e "require('dotenv').config({path:'../.env'}); process.stdout.write(process.env.PORT||'8787')" 2>/dev/null || echo 8787)
else
NET_PORT := $(PORT)
endif
PIDFILE := .lm-dash.pid
LOGFILE := .lm-dash.log

.PHONY: help env-check install rebuild-sqlite build-native dev typecheck test ci lint pre-commit up up-start logs down restart status health health-pretty clean clean-logs

.DEFAULT_GOAL := help

help: ## List targets
	@echo "LM Studio Dash — host targets"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?##' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "Vars: PORT=$(PORT)  NET_PORT=$(NET_PORT)  PIDFILE=$(PIDFILE)  LOGFILE=$(LOGFILE)"
	@echo ""
	@echo "Apple Silicon (GPU / power / temps): brew install macmon — see docs/configuration.md and .env.example (LM_DASH_MACMON_*)."
	@echo "Fan RPM: prefer brew install ismc (LM_DASH_ISMC_*) — docs/configuration.md; optional root powermetrics fan pass (LM_DASH_POWERMETRICS_FAN)."

env-check: ## Require .env (see .env.example)
	@test -f .env || (echo "Missing .env — cp .env.example .env  (set API_KEY)"; exit 1)
	@echo ".env OK"

install: ## npm ci at repo root
	npm ci

rebuild-sqlite: ## Rebuild better-sqlite3 for current Node (use after Node upgrade if server crashes at startup)
	npm rebuild better-sqlite3 -w server

build-native: ## Build static client + server bundle
	npm run build

dev: ## Vite + API together (foreground; Ctrl+C stops)
	npm run dev

typecheck: ## TypeScript (server + client workspaces)
	npm run typecheck

test: ## Vitest (server + client)
	npm test

ci: typecheck test ## CI-style gate (typecheck + tests; use `make lint` if pre-commit is installed)

lint: ## File hygiene + typecheck via pre-commit (requires: python3 -m pip install pre-commit; npm ci)
	@command -v pre-commit >/dev/null 2>&1 || (echo "Install pre-commit: python3 -m pip install --user pre-commit  (then add ~/.local/bin to PATH if needed)"; exit 1)
	pre-commit run --all-files

pre-commit: lint ## Alias for `make lint`

up-start: env-check install build-native ## Build, install, start production server in background
	@if [ -f $(PIDFILE) ] && kill -0 $$(cat $(PIDFILE)) 2>/dev/null; then \
	  echo "Already running (PID $$(cat $(PIDFILE))). Run: make down"; exit 1; \
	fi
	@if command -v lsof >/dev/null 2>&1; then \
	  if lsof -iTCP:$(NET_PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "Refusing to start: TCP port $(NET_PORT) is already in use (another process will answer /api/health, but this start would fail with EADDRINUSE)."; \
	    lsof -iTCP:$(NET_PORT) -sTCP:LISTEN || true; \
	    echo "Free the port (e.g. stop Docker publish on $(NET_PORT)), set a different PORT in .env, or run: make PORT=<free> up-start"; \
	    exit 1; \
	  fi; \
	fi
	@rm -f $(LOGFILE); touch $(LOGFILE)
	@echo "Starting dashboard → $(LOGFILE) (NET_PORT=$(NET_PORT); override with PORT=...)"
	@sh -c 'nohup npm start >> "$(LOGFILE)" 2>&1 & echo $$! > "$(PIDFILE)"'
	@for i in $$(seq 1 50); do \
	  if curl -sfS "http://127.0.0.1:$(NET_PORT)/api/health" >/dev/null 2>&1; then \
	    echo "Health OK (port $(NET_PORT))"; \
	    exit 0; \
	  fi; \
	  sleep 0.2; \
	done; \
	echo "Note: server did not become healthy in time; check $(LOGFILE) or set PORT=... / .env PORT"

up: up-start logs ## Same as up-start then follow logs (Ctrl+C stops tail only; use make down to stop server)

logs: ## Follow $(LOGFILE) (Ctrl+C stops tail only)
	@test -f $(LOGFILE) || (echo "No $(LOGFILE). Run: make up-start"; exit 1)
	@tail -f $(LOGFILE)

down: ## Stop background server from $(PIDFILE)
	@if [ ! -f $(PIDFILE) ]; then echo "No $(PIDFILE); nothing to stop."; exit 0; fi
	@pid=$$(cat $(PIDFILE)); \
	if kill -0 $$pid 2>/dev/null; then \
	  kill $$pid 2>/dev/null || true; \
	  sleep 0.35; \
	  kill -9 $$pid 2>/dev/null || true; \
	  echo "Stopped PID $$pid"; \
	else \
	  echo "Stale PID file (process $$pid not running)"; \
	fi
	@rm -f $(PIDFILE)

restart: down up-start ## Stop then start in background (no log follow)

status: ## Show whether $(PIDFILE) process is alive
	@if [ -f $(PIDFILE) ] && kill -0 $$(cat $(PIDFILE)) 2>/dev/null; then \
	  echo "Running PID $$(cat $(PIDFILE))"; \
	else \
	  echo "Not running"; \
	fi

health: ## GET /api/health
	@curl -sfS "http://127.0.0.1:$(NET_PORT)/api/health" && echo "" || { echo "Health failed (NET_PORT=$(NET_PORT) or server down?)"; exit 1; }

health-pretty: ## GET /api/health with jq when available
	@curl -sfS "http://127.0.0.1:$(NET_PORT)/api/health" | (command -v jq >/dev/null && jq . || cat -)

clean-logs: ## Remove $(LOGFILE) and $(PIDFILE)
	@rm -f $(LOGFILE) $(PIDFILE); echo "Removed $(LOGFILE) and $(PIDFILE) if present."

clean: clean-logs ## Remove logs, build output, installed packages, and local data for a fresh checkout
	@rm -rf node_modules client/node_modules server/node_modules dist client/dist server/dist coverage .vite data server/data
	@echo "Removed node_modules, build output, coverage, and local data if present."
