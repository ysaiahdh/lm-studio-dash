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
    HOST: z.string().default("0.0.0.0"),
    LM_BASE_URL: z.string().url().default("http://127.0.0.1:1234"),
    LM_API_TOKEN: z.string().optional(),
    LMS_PATH: z.string().optional(),
    API_KEY: z.string().optional(),
    REQUIRE_API_KEY_FOR_READS: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    DB_PATH: z.string().default("./data/lm-dash.db"),
    METRICS_RETENTION_DAYS: z.coerce.number().min(1).max(3650).default(30),
    /** Hardware + SQLite sample cadence (systeminformation, disk, net, etc.). Default is conservative for laptop idle / LM inference. */
    SAMPLE_INTERVAL_MS: z.coerce.number().min(500).max(60000).default(5000),
    /**
     * Min time between `lms ps` + LM HTTP `/api/v0/models` in the sampler.
     * When unset, the server uses max(SAMPLE_INTERVAL_MS, 15s) so LM Studio is not hit on every hardware tick.
     * Hardware rows still insert every SAMPLE_INTERVAL_MS; between LM polls last LM payloads are reused.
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
    LMS_PS_CACHE_MS: z.coerce.number().min(0).max(120_000).default(5000),
    DISK_CHECK_PATH: z.string().optional(),
    PROXY_PORT: z.coerce.number().optional(),
    PROXY_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    CORS_ORIGIN: z.string().default("*"),
    LMSTUDIO_MODELS_ROOT: z.string().optional(),
    /**
     * Apple Silicon only: merge one-shot `powermetrics` sample (CPU/GPU power mW, GPU idle → util).
     * off = never spawn; auto|on = try `/usr/bin/powermetrics` (requires root); on same as auto here.
     */
    LM_DASH_POWERMETRICS: z.enum(["off", "on", "auto"]).default("auto"),
    /** Min milliseconds between powermetrics subprocess runs (Apple Silicon). */
    LM_DASH_POWERMETRICS_INTERVAL_MS: z.coerce.number().min(2000).max(300_000).default(15_000),
    /** Override path to powermetrics binary (default /usr/bin/powermetrics). */
    LM_DASH_POWERMETRICS_PATH: z.string().optional(),
    /**
     * Apple Silicon: optional second `powermetrics -s smc` pass to read fan RPM from SMC text output (root).
     * off = never; auto|on = try when LM_DASH_POWERMETRICS is not off.
     */
    /** Default `off`: extra SMC fan pass is another root `powermetrics` spawn when main powermetrics is on. */
    LM_DASH_POWERMETRICS_FAN: z.enum(["off", "on", "auto"]).default("off"),
    /**
     * Apple Silicon: merge metrics from `macmon` (brew install macmon) — same sudo-less IOReport/SMC path
     * used by tools like https://mac-stats.com/ (Stats app). `pipe` subprocess or optional HTTP `serve` URL.
     */
    LM_DASH_MACMON: z.enum(["off", "on", "auto"]).default("auto"),
    /** If set, `GET` this URL for JSON (e.g. http://127.0.0.1:9090/json when `macmon serve` runs). Overrides `macmon pipe`. */
    LM_DASH_MACMON_URL: z.string().url().optional(),
    /** Path to `macmon` binary when not on PATH (pipe mode only). */
    LM_DASH_MACMON_PATH: z.string().optional(),
    /** Min ms between macmon samples. */
    LM_DASH_MACMON_INTERVAL_MS: z.coerce.number().min(500).max(120_000).default(8000),
    /** Per-sample window passed to macmon `get_metrics` via global `-i` (ms); macmon averages several IOReport deltas internally. */
    LM_DASH_MACMON_SAMPLE_MS: z.coerce.number().min(200).max(5000).default(900),
    /** Lines read from `macmon pipe` per poll (each line is one full macmon sample); averaged for stability. */
    LM_DASH_MACMON_PIPE_SAMPLES: z.coerce.number().min(1).max(12).default(2),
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

function parseEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment variables");
  }
  return parsed.data;
}

export const env = parseEnv();
