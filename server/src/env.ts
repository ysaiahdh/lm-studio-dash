import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

const __envDir = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.join(__envDir, "../../.env") });
loadDotenv({ path: path.join(__envDir, "../.env") });

const envSchema = z.object({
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
  SAMPLE_INTERVAL_MS: z.coerce.number().min(500).max(60000).default(3000),
  DISK_CHECK_PATH: z.string().optional(),
  PROXY_PORT: z.coerce.number().optional(),
  PROXY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  CORS_ORIGIN: z.string().default("*"),
  LMSTUDIO_MODELS_ROOT: z.string().optional(),
  /** Optional JSON file (path) merged into each hardware sample for power fields when OS metrics are missing (e.g. macOS). */
  LM_DASH_HW_METRICS_FILE: z.string().optional(),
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
