# AGENTS.md — lm-studio-dash (Windows x86_64 Edition)

## Project Overview

Full-stack monitoring dashboard and OpenAI-compatible SSE proxy for **LM Studio**, built with:

- **Client**: React, TypeScript, Vite, Tailwind CSS, Shadcn/UI (`client/`)
- **Server**: Node.js, TypeScript, SQLite (`server/`)
- **Target platform**: Windows 10/11 x86_64 with NVIDIA dual-GPU setup (e.g., RTX 4070 SUPER 12 GB + RTX 3070 8 GB) and multi-model concurrent inference.

## Key Architecture Paths

- **Hardware Telemetry (Backend)**:
  - `server/src/metricsSampler.ts`: Main polling loop for CPU, RAM, GPU, and LM Studio status.
  - `server/src/gpuMemoryProbe.ts`: GPU VRAM probing (currently includes macOS/Apple Silicon logic via `appleSiliconMetrics.ts`, `macmonMetrics.ts`, `ismcFan.ts`, `powermetricsFan.ts`).
  - `server/src/hostMemUsedBytes.ts`: Host RAM usage calculation.
- **LM Studio Integration & Proxy (Backend)**:
  - `server/src/proxy.ts`, `server/src/proxyCompletionBody.ts`, `server/src/sseCompletion.ts`: OpenAI/SSE proxy and streaming metrics.
  - `server/src/lmsRunner.ts`, `server/src/lmStudioV0Models.ts`, `server/src/lmsCatalogLoadedKeys.ts`: CLI (`lms`) and API v0 model discovery.
  - `server/src/analyticsApi.ts`, `server/src/liveActivity.ts`, `server/src/db/index.ts`: SQLite persistence and analytics endpoints.
- **UI & Pages (Frontend)**:
  - `client/src/pages/Hardware.tsx` & `client/src/pages/hardware-console.css`: Hardware telemetry console.
  - `client/src/pages/Models.tsx` & `client/src/pages/Overview.tsx`: Model management and global KPIs.
  - `client/src/pages/Activity.tsx` & `client/src/components/ActivityTrendsPanel.tsx`: Live activity and historical charts.
  - `client/src/components/Layout.tsx`, `client/src/components/StatusBar.tsx`, `client/src/index.css`: Shell, status bar, and design tokens.

## Engineering Rules & Conventions

1. **Windows x86_64 First (Graceful Fallbacks)**:
   - Never assume macOS tools (`powermetrics`, `macmon`, `ismcFan`) exist on `process.platform === 'win32'`. Gate all Darwin-only probes strictly behind `process.platform === 'darwin'`.
   - Use **`nvidia-smi`** (CSV output with `--query-gpu=index,name,uuid,memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw,power.limit,clocks.sm,clocks.mem,fan.speed --format=csv,noheader,nounits`) for multi-GPU telemetry on Windows/Linux.
   - Ensure `lms` CLI invocations in `lmsRunner.ts` work with Windows paths/shells (e.g., `lms.exe` or resolving via `PATH` without POSIX-only assumptions).
   - Provide `npm` scripts that work natively on Windows PowerShell/CMD (avoid Unix-only `make` dependencies).
2. **Dual-GPU & Multi-GPU Data Model**:
   - Always represent GPUs as an **array** (`gpus: GpuMetric[]`), never a single flat object.
   - Keep backwards compatibility for aggregate totals (`totalVramUsedBytes`, `totalVramTotalBytes`, `avgGpuTempC`, `totalPowerWatts`) while exposing per-GPU stats indexed by `index`.
3. **Multi-Model Support**:
   - Treat loaded models as an array (`loadedModels: LoadedModel[]`), supporting concurrent models routed on different GPUs or split across GPUs.
   - In `proxy.ts`, `sseCompletion.ts`, `liveActivity.ts`, and `analyticsApi.ts`, always tag requests, live activity, and metrics with the specific `model` key so charts and tables can filter/compare per model.
4. **UI / Styling Guidelines**:
   - Modern dark observability aesthetic (crisp surfaces, subtle borders, monospace tabular numerals `tabular-nums` for live metrics, high-contrast status accents for GPU 0 / GPU 1 and active models).
   - Preserve existing Shadcn/UI primitives in `client/src/components/ui/` and Tailwind theme tokens in `client/src/index.css`.
5. **Testing & Verification**:
   - Do not delete existing tests; update or add Vitest unit tests in `server/test/` and `client/src/` for every new parser (especially `nvidia-smi` CSV parsing and multi-model payloads).
   - Keep TypeScript strictness clean across both `server` and `client`.

## Commands

- Server dev: `npm --prefix server run dev`
- Client dev: `npm --prefix client run dev`
- Server tests: `npm --prefix server test`
- Client tests: `npm --prefix client test`
- Typecheck / build: `npm --prefix server run build && npm --prefix client run build`
