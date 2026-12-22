/** Parse `metric_samples.active_models_json` from the sampler. */
export function parseActiveModelsJson(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const p = JSON.parse(raw) as unknown;
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  } catch {
    return [];
  }
}

export type ActiveModelStatus = "active" | "idle";

/** Enriched per-model telemetry returned by `/api/models/active` and `/api/overview/dashboard`. */
export type ActiveModelInfo = {
  model: string;
  loaded: boolean;
  active: boolean;
  status: ActiveModelStatus;
  quantization: string | null;
  sizeBytes: number | null;
  contextLength: number | null;
  maxContextLength: number | null;
  publisher: string | null;
  architecture: string | null;
  gpu: string | null;
  recentRequests: number;
  recentPromptTokens: number;
  recentCompletionTokens: number;
  tokensPerSecond: number | null;
  avgTtftMs: number | null;
  avgLatencyMs: number | null;
  lastRequestTs: number | null;
  requests24h: number;
  completionTokens24h: number;
};

export type ActiveModelsSnapshot = {
  at: number;
  windowMs: number;
  models: ActiveModelInfo[];
};
