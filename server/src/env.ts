import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

const __envDir = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.join(__envDir, "../../.env") });
loadDotenv({ path: path.join(__envDir, "../.env") });

const envSchema = z
  .object({
    PORT: z.coerce.number().default(8787),
    /** Bind address for dashboard API + static UI. Default 0.0.0.0 = LAN + Tailscale reachable. */
    HOST: z.string().trim().min(1).default("0.0.0.0"),
    LM_BASE_URL: z.string().url().default("http://127.0.0.1:1234"),
    LM_API_TOKEN: z.string().optional(),
    LMS_PATH: z.string().optional(),
    API_KEY: z.string().optional(),
    /**
     * When `API_KEY` is set and the browser sends no key: if true (default), same-machine loopback and
     * typical private LAN source addresses may receive an automatic `X-API-Key` (never when `X-Forwarded-For` is set).
     * Set to false to only auto-inject on loopback (stricter LAN posture).
     */
    LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    REQUIRE_API_KEY_FOR_READS: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    DB_PATH: z.string().default("./data/lm-dash.db"),
    METRICS_RETENTION_DAYS: z.coerce.number().min(1).max(3650).default(30),
    /** Hardware + SQLite sample cadence. Default 10s limits subprocess / IO churn on laptops under load. */
    SAMPLE_INTERVAL_MS: z.coerce.number().min(500).max(60000).default(10_000),
    /**
     * Min time between `lms ps --json` runs in the sampler (loaded instances + `active_models_json`).
     * HTTP `GET /api/v0/models` (catalog blob) is spaced separately (5 min floor in code when healthy).
     * When unset, uses max(SAMPLE_INTERVAL_MS, 30s) for `lms ps` so LM is not hit every hardware tick.
     * Hardware rows still insert every SAMPLE_INTERVAL_MS; between polls last payloads are reused.
     */
    LM_POLL_INTERVAL_MS: z.coerce.number().min(500).max(600_000).optional(),
    /**
     * Max characters stored per `ps_json` / `models_json` column (long tail truncated with marker).
     */
    METRICS_JSON_MAX_CHARS: z.coerce.number().min(2048).max(2_000_000).default(65_536),
    /**
     * Optional short TTL cache for `lms ps` subprocess (API route + sampler share last result).
     * Set 0 to disable.
     */
    LMS_PS_CACHE_MS: z.coerce.number().min(0).max(120_000).default(10_000),
    DISK_CHECK_PATH: z.string().optional(),
    PROXY_PORT: z.coerce.number().optional(),
    PROXY_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    /** Comma-separated allowed origins, or "*" to reflect any origin (LAN/Tailscale browser). */
    CORS_ORIGIN: z.string().default("*"),
    LMSTUDIO_MODELS_ROOT: z.string().optional(),
    /**
     * Apple Silicon only: merge one-shot `powermetrics` sample (CPU/GPU power mW, GPU idle → util).
     * off = never spawn; auto|on = try `/usr/bin/powermetrics` (requires root); on same as auto here.
     */
    LM_DASH_POWERMETRICS: z.enum(["off", "on", "auto"]).default("auto"),
    /** Min milliseconds between powermetrics subprocess runs (Apple Silicon). Root IOKit work — default spaced out. */
    LM_DASH_POWERMETRICS_INTERVAL_MS: z.coerce.number().min(5000).max(300_000).default(25_000),
    /** Override path to powermetrics binary (default /usr/bin/powermetrics). */
    LM_DASH_POWERMETRICS_PATH: z.string().optional(),
    /**
     * Apple Silicon: optional `powermetrics -s smc` text pass for fan RPM (root; often unavailable on current macOS).
     * off = never; auto|on = try when LM_DASH_POWERMETRICS_FAN is not off.
     */
    /** Default `off`: optional root `powermetrics` SMC text pass; many macOS versions no longer ship `-s smc`. */
    LM_DASH_POWERMETRICS_FAN: z.enum(["off", "on", "auto"]).default("off"),
    /**
     * Apple Silicon: read SMC fan RPM via [iSMC](https://github.com/dkorunic/iSMC) `fans -o json` (`brew install ismc`).
     * off = never; auto = try when the binary exists; on = always attempt (logs on failure).
     */
    LM_DASH_ISMC: z.enum(["off", "on", "auto"]).default("auto"),
    /** Min milliseconds between `ismc` fan subprocess runs. */
    LM_DASH_ISMC_INTERVAL_MS: z.coerce.number().min(5000).max(300_000).default(25_000),
    /** Override path to `ismc` (default: resolve `ismc` on PATH). */
    LM_DASH_ISMC_PATH: z.string().optional(),
    /**
     * Apple Silicon: merge metrics from `macmon` (brew install macmon) — same sudo-less IOReport/SMC path
     * used by tools like https://mac-stats.com/ (Stats app). `pipe` subprocess or optional HTTP `serve` URL.
     */
    LM_DASH_MACMON: z.enum(["off", "on", "auto"]).default("auto"),
    /** If set, `GET` this URL for JSON (e.g. http://127.0.0.1:9090/json when `macmon serve` runs). Overrides `macmon pipe`. */
    LM_DASH_MACMON_URL: z.string().url().optional(),
    /** Path to `macmon` binary when not on PATH (pipe mode only). */
    LM_DASH_MACMON_PATH: z.string().optional(),
    /** Min ms between macmon subprocess/HTTP polls. Kept >= sample cadence by default to avoid overlapping IOReport work. */
    LM_DASH_MACMON_INTERVAL_MS: z.coerce.number().min(2000).max(120_000).default(20_000),
    /** Per-sample window passed to macmon `get_metrics` via global `-i` (ms); macmon averages several IOReport deltas internally. */
    LM_DASH_MACMON_SAMPLE_MS: z.coerce.number().min(200).max(5000).default(1200),
    /** Lines read from `macmon pipe` per poll; 1 minimizes CLI/IOReport load (macmon still smooths internally per line). */
    LM_DASH_MACMON_PIPE_SAMPLES: z.coerce.number().min(1).max(12).default(1),
    /**
     * When true (default), spawns two long-lived `lms log stream` subprocesses:
     * `--source server --json` (prompt-cache lines → `cache_log_events`) and
     * `--source model --json --stats` (`llm.prediction.input` + `llm.prediction.output`, LM CLI default; output rows → `completion_observations` with `ingest_channel=lms_log`, enriched from input when session keys are only on the input event).
     * Set false if the subprocesses cause issues or LM Studio CLI is unavailable.
     */
    LM_DASH_CACHE_LOG_INGEST: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    /**
     * When LM Studio omits `response_id` / `conversation_id` on `llm.prediction.output` (common),
     * assign shared **`lms_ses_<hash>`** keys per model for completions whose LM timestamps fall within
     * **`LM_DASH_DIAGNOSTICS_CONV_GAP_MS`** (burst grouping). Set false to leave those columns null.
     */
    LM_DASH_SYNTHETIC_DIAGNOSTICS_IDS: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    /**
     * Max milliseconds between consecutive **`llm.prediction.output`** events (same model) that still share
     * one synthetic **`lms_ses_*`** session when LM omits real ids. Default 3 minutes.
     */
    LM_DASH_DIAGNOSTICS_CONV_GAP_MS: z.coerce.number().min(15_000).max(3_600_000).default(180_000),
    /**
     * Live activity (`/api/live/activity`): only JSON-parse every Nth completion SSE `data:` line (full/redacted/metadata).
     * 1 = every line (default). 2–8 reduces CPU when many concurrent streams feed `noteSseDataLineFromChunk`.
     */
    LIVE_ACTIVITY_PARSE_STRIDE: z.coerce.number().int().min(1).max(32).default(1),
    /**
     * Dashboard `/api/lm/chat-stream`: max UTF-8 carry when reassembling SSE lines before `\n` (defensive cap).
     * Legacy alias: if unset, `PROXY_SSE_LINE_CARRY_MAX_CHARS` is read at process start.
     */
    CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS: z.coerce
      .number()
      .int()
      .min(4096)
      .max(2_097_152)
      .default(262_144),
    /**
     * SQLite busy handler wait in ms (WAL writer vs readers). Applied on every open; use 0 for no wait (SQLite default).
     */
    SQLITE_BUSY_TIMEOUT_MS: z.coerce.number().int().min(0).max(120_000).default(8000),
    /** Pino level: trace|debug|info|warn|error|fatal. Higher verbosity → more request/detail logs. */
    LOG_LEVEL: z
      .enum(["trace", "debug", "info", "warn", "error", "fatal"])
      .default("info"),
    /** Append same NDJSON lines as stdout (compact one line per event). Empty = file logging off. */
    LOG_FILE: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const lmPoll = data.LM_POLL_INTERVAL_MS;
    if (lmPoll != null && lmPoll < data.SAMPLE_INTERVAL_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "LM_POLL_INTERVAL_MS must be >= SAMPLE_INTERVAL_MS",
        path: ["LM_POLL_INTERVAL_MS"],
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** `PROXY_SSE_LINE_CARRY_MAX_CHARS` predates the thin proxy; map it when the new name is unset. */
function applyLegacyChatStreamSseCarryEnv(): void {
  const cur = process.env.CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS;
  const legacy = process.env.PROXY_SSE_LINE_CARRY_MAX_CHARS;
  if ((cur == null || String(cur).trim() === "") && legacy != null && String(legacy).trim() !== "") {
    process.env.CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS = legacy;
  }
}

function parseEnv(): Env {
  applyLegacyChatStreamSseCarryEnv();
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment variables");
  }
  return parsed.data;
}

export const env = parseEnv();
