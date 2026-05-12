# LM Studio Dash — Docker-first workflow
# Examples: `make up`  `make health PORT=9000`  `make exec CMD="ls /app/data"`

SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c

COMPOSE ?= docker compose
SERVICE ?= lm-studio-dash

# Published HTTP port (match PORT in .env for health checks)
PORT ?= 8787

.PHONY: help env-check build up down restart rebuild logs logs-once ps top health health-pretty config inspect stats stats-watch disk volume-ls shell exec clean clean-all prune-dangling install dev typecheck build-native test start stop status resources sh up-host-lms

.DEFAULT_GOAL := help

help: ## List targets
	@echo "LM Studio Dash — make targets"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?##' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "Vars: COMPOSE=$(COMPOSE) SERVICE=$(SERVICE) PORT=$(PORT)"

# --- Environment -------------------------------------------------------------

env-check: ## Require .env (see .env.example)
	@test -f .env || (echo "Missing .env — cp .env.example .env  (set API_KEY)"; exit 1)
	@echo ".env OK"

# --- Docker lifecycle --------------------------------------------------------

build: env-check ## Build image (no start)
	$(COMPOSE) build $(SERVICE)

up: env-check ## Build if needed and start in background
	$(COMPOSE) up --build -d

up-host-lms: env-check ## Same as up but mounts HOST_LMS_DIR → /host-lms (Linux host + Linux lms only)
	@test -n "$(HOST_LMS_DIR)" || (echo 'Set HOST_LMS_DIR to the host folder that contains the lms binary, e.g. export HOST_LMS_DIR=$$HOME/.cache/lm-studio/bin'; exit 1)
	$(COMPOSE) -f docker-compose.yml -f docker-compose.host-lms.yml up --build -d

start: up ## Alias for make up

down: ## Stop containers (named volume kept)
	$(COMPOSE) down

stop: down ## Alias for make down

restart: ## Restart the dashboard container
	$(COMPOSE) restart $(SERVICE)

rebuild: env-check ## No-cache build and recreate container
	$(COMPOSE) build --no-cache $(SERVICE)
	$(COMPOSE) up -d --force-recreate $(SERVICE)

logs: ## Follow logs (^C)
	$(COMPOSE) logs -f --tail=200 $(SERVICE)

logs-once: ## Last 200 log lines
	$(COMPOSE) logs --tail=200 $(SERVICE)

# --- Status & health ---------------------------------------------------------

ps: ## Compose status (ports, state)
	$(COMPOSE) ps -a

status: ps ## Alias for make ps

top: ## Processes inside the container
	@$(COMPOSE) top $(SERVICE) 2>/dev/null || { echo "Container not running"; exit 1; }

health: ## GET /api/health (localhost; set PORT=)
	@curl -sfS "http://127.0.0.1:$(PORT)/api/health" && echo "" || { echo "Health check failed (PORT=$(PORT) or server down?)"; exit 1; }

health-pretty: ## GET /api/health with jq when available
	@curl -sfS "http://127.0.0.1:$(PORT)/api/health" | (command -v jq >/dev/null && jq . || cat -)

config: env-check ## Show resolved compose config
	$(COMPOSE) config

inspect: ## Inspect running container (image, state, OOM)
	@cid=$$($(COMPOSE) ps -q $(SERVICE) 2>/dev/null); \
	if [[ -z "$$cid" ]]; then echo "No running container"; exit 1; fi; \
	echo "Name: $$(docker inspect -f '{{.Name}}' "$$cid")"; \
	echo "Image: $$(docker inspect -f '{{.Config.Image}}' "$$cid")"; \
	echo "Started: $$(docker inspect -f '{{.State.StartedAt}}' "$$cid")"; \
	echo "Status: $$(docker inspect -f '{{.State.Status}}' "$$cid")"; \
	echo "OOMKilled: $$(docker inspect -f '{{.State.OOMKilled}}' "$$cid")"

# --- Resource usage ----------------------------------------------------------

stats: ## One-shot CPU / memory / IO for $(SERVICE)
	@cid=$$($(COMPOSE) ps -q $(SERVICE) 2>/dev/null); \
	if [[ -z "$$cid" ]]; then echo "No running container for $(SERVICE)"; exit 1; fi; \
	docker stats --no-stream "$$cid"

resources: stats ## Alias for make stats

stats-watch: ## Live docker stats (^C)
	@cid=$$($(COMPOSE) ps -q $(SERVICE) 2>/dev/null); \
	if [[ -z "$$cid" ]]; then echo "No running container"; exit 1; fi; \
	docker stats "$$cid"

disk: ## Docker disk usage (images, volumes, build cache)
	@docker system df -v 2>/dev/null || docker system df

volume-ls: ## List Docker volumes (trimmed)
	@docker volume ls 2>/dev/null | head -40

# --- Shell & exec ------------------------------------------------------------

shell: ## Interactive shell in container
	@$(COMPOSE) exec $(SERVICE) sh -c 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi' || \
	 (echo "Exec failed — run: make up"; exit 1)

sh: shell ## Alias for make shell

# Usage: make exec CMD='ls -la /app/data'
exec: ## Run CMD inside container (pass CMD='...')
	@test -n "$(CMD)" || (echo 'Example: make exec CMD="ls -la /app/data"'; exit 1)
	$(COMPOSE) exec $(SERVICE) sh -lc '$(CMD)'

# --- Cleanup -----------------------------------------------------------------

clean: down ## Stop stack; SQLite volume kept
	@echo "Stopped. Volume lm_dash_data is kept."

clean-all: ## down -v (deletes SQLite volume — destructive)
	@echo "Runs: $(COMPOSE) down -v  (removes lm_dash_data). Ctrl+C to abort, Enter to continue"; read -r _
	$(COMPOSE) down -v

prune-dangling: ## Print suggested image prune command
	@echo "Optional reclaim: docker image prune -f"

# --- Host dev (not Docker) ---------------------------------------------------

install: ## npm ci
	npm ci

dev: ## npm run dev
	npm run dev

typecheck: ## npm run typecheck
	npm run typecheck

build-native: ## npm run build
	npm run build

test: ## npm test (Vitest: server + client)
	npm test
