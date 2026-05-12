# LM Studio Dash — host (Node.js) workflow

SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c

# Match PORT in .env for health checks (default 8787)
PORT ?= 8787
PIDFILE := .lm-dash.pid
LOGFILE := .lm-dash.log

.PHONY: help env-check install build-native dev typecheck test ci up up-start logs down restart status health health-pretty clean-logs

.DEFAULT_GOAL := help

help: ## List targets
	@echo "LM Studio Dash — host targets"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?##' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "Vars: PORT=$(PORT)  PIDFILE=$(PIDFILE)  LOGFILE=$(LOGFILE)"

env-check: ## Require .env (see .env.example)
	@test -f .env || (echo "Missing .env — cp .env.example .env  (set API_KEY)"; exit 1)
	@echo ".env OK"

install: ## npm ci at repo root
	npm ci

build-native: ## Build static client + server bundle
	npm run build

dev: ## Vite + API together (foreground; Ctrl+C stops)
	npm run dev

typecheck: ## TypeScript (server + client workspaces)
	npm run typecheck

test: ## Vitest (server + client)
	npm test

ci: typecheck test ## CI-style gate

up-start: env-check install build-native ## Build, install, start production server in background
	@command -v npm >/dev/null || (echo "npm not found"; exit 1)
	@if [ -f $(PIDFILE) ] && kill -0 $$(cat $(PIDFILE)) 2>/dev/null; then \
	  echo "Already running (PID $$(cat $(PIDFILE))). Run: make down"; exit 1; \
	fi
	@rm -f $(LOGFILE); touch $(LOGFILE)
	@echo "Starting dashboard → $(LOGFILE) (use PORT in .env; default 8787)"
	@sh -c 'nohup npm start >> "$(LOGFILE)" 2>&1 & echo $$! > "$(PIDFILE)"'
	@sleep 0.6
	@curl -sfS "http://127.0.0.1:$(PORT)/api/health" >/dev/null && echo "Health OK (port $(PORT))" || \
	  echo "Note: server may still be starting, or set PORT=... to match .env"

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
	@curl -sfS "http://127.0.0.1:$(PORT)/api/health" && echo "" || { echo "Health failed (PORT=$(PORT) or server down?)"; exit 1; }

health-pretty: ## GET /api/health with jq when available
	@curl -sfS "http://127.0.0.1:$(PORT)/api/health" | (command -v jq >/dev/null && jq . || cat -)

clean-logs: ## Remove $(LOGFILE) and $(PIDFILE)
	@rm -f $(LOGFILE) $(PIDFILE); echo "Removed $(LOGFILE) and $(PIDFILE) if present."
