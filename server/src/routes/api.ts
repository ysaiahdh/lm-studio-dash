import { PassThrough, Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../env.js";
import { toErrMessage, upstreamLmConnectionHint } from "../errorMessage.js";
import { assertReadAuth, assertWriteAuth } from "../auth.js";
import { getDb, insertEvent, insertChatTurnSnapshot } from "../db/index.js";
import { attachGpuFields } from "../gpuApiShape.js";
import {
  consumeSseUtf8ForFirstStreamedToken,
  parsedUsageFromRollup,
  withFallbackStreamTps,
  emptySseRollupState,
  ingestSseDataLineIntoRollup,
  type SseLineCarry,
} from "../sseCompletion.js";
import {
  loadServerPrefs,
  patchServerPrefs,
  clearTelemetryPrefs,
  clearAdvancedPrefs,
  getRuntimeListenHost,
  getListenHost,
  networkRestartPending,
  type TelemetryPrefs,
  type AdvancedPrefs,
  type RuntimePrefs,
} from "../serverPrefs.js";
import { formatDashboardLocalUrl } from "../dashboardUrl.js";
import { httpUrlsForIpv4Port, listLanIpv4Addresses } from "../lanIpv4.js";
import {
  effectiveLmApiToken,
  effectiveProxyEnabled,
  effectiveProxyPort,
  lmApiTokenOverriddenByPrefs,
  proxyEnabledOverriddenByPrefs,
} from "../runtimeSettings.js";
import {
  effectiveProxyBasicUser,
  effectiveProxyInboundKey,
} from "../proxyInboundAuth.js";
import { restartProxyFromPrefs } from "../proxyRuntime.js";
import {
  CLEAR_APPLICATION_MEMORY_CONFIRM,
  wipeApplicationMemory,
} from "../clearApplicationMemory.js";
import {
  LM_POLL_DEFAULT_FLOOR_MS,
  getTelemetrySamplingConfig,
  telemetryPrefOverrideKeys,
  validateTelemetryPrefPatch,
} from "../effectiveTelemetry.js";
import {
  advancedPrefOverrideKeys,
  effectiveLiveActivityParseStride,
  effectiveChatStreamSseLineCarryMaxChars,
} from "../effectiveAdvanced.js";
import {
  lmsLsJson,
  lmsPsJson,
  lmsLoad,
  lmsUnload,
  lmsServerStart,
  lmsServerStop,
  lmsServerStatus,
  streamLmsGet,
  buildLoadArgs,
  runLms,
  getResolvedLmsBinary,
  spawnLmsLogStream,
} from "../lmsRunner.js";
import { syncCacheLogIngestWithEffective } from "../lmsCacheLogIngest.js";
import { syncModelCompletionLogIngestWithEffective } from "../lmsModelCompletionLogIngest.js";
import { registerAnalyticsApi } from "../analyticsApi.js";
import { getSamplerLmHealth } from "../metricsSampler.js";
import { resolveHfModelIds } from "../hfModelCache.js";
import { resolveHfContextBounds } from "../hfContextBounds.js";
import { getDashboardLogsSnapshot } from "../dashboardLogBuffer.js";
import { getDashboardLogStorageStats } from "../logStorageStats.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { enumerateModelRemoveCandidates } from "../modelRemovePath.js";
import {
  extractLmStudioOpenAiModelIds,
  fetchLmStudioV0ModelsRaw,
} from "../lmStudioV0Models.js";
import { appendUtf8ChunkEmitCompleteLines, type SseUtf8LineBuffer } from "../sseUtf8LineAccumulator.js";
import { fileURLToPath } from "node:url";

const loadBody = z.object({
  modelKey: z.string().min(1),
  gpu: z.string().optional(),
  contextLength: z.number().int().positive().optional(),
  parallel: z.number().int().positive().optional(),
  ttl: z.number().int().nonnegative().optional(),
  identifier: z.string().optional(),
  estimateOnly: z.boolean().optional(),
});

const unloadBody = z.object({
  modelKey: z.string().optional(),
  all: z.boolean().optional(),
});

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/health", async () => {
    const row = getDb()
      .prepare(
        `SELECT ts, lm_api_ok FROM metric_samples ORDER BY ts DESC LIMIT 1`
      )
      .get() as { ts: number | null; lm_api_ok: number | null } | undefined;
    const lmPoll = getSamplerLmHealth();
    return {
      ok: true,
      time: Date.now(),
      lmBaseUrl: env.LM_BASE_URL,
      listenHost: getRuntimeListenHost() ?? getListenHost(),
      listenPort: env.PORT,
      lastSampleTs: row?.ts ?? null,
      lmApiOk: row?.lm_api_ok == null ? null : Boolean(row.lm_api_ok),
      lastLmPollTs: lmPoll.lastLmPollTs,
      lmPollIntervalMs: lmPoll.lmPollIntervalMs,
      lmApiOkLastPoll: lmPoll.lmApiOkLastPoll,
    };
  });

  app.get("/api/dashboard/logs", async (req) => {
    assertReadAuth(req);
    return { lines: getDashboardLogsSnapshot() };
  });

  app.get("/api/dashboard/log-storage", async (req) => {
    assertReadAuth(req);
    return getDashboardLogStorageStats();
  });

  app.get("/api/meta", async (req) => {
    assertReadAuth(req);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const serverPkg = path.join(here, "../../package.json");
    let serverVersion = "unknown";
    try {
      const raw = fs.readFileSync(serverPkg, "utf8");
      serverVersion = (JSON.parse(raw) as { version?: string }).version ?? "unknown";
    } catch {
      /* ignore */
    }
    return {
      serverVersion,
      node: process.version,
      platform: process.platform,
    };
  });

  app.get("/api/config", async (req) => {
    assertReadAuth(req);
    const bindHost = getRuntimeListenHost() ?? getListenHost();
    const lanIpv4 = listLanIpv4Addresses();
    const dashboardLanUrls = httpUrlsForIpv4Port(lanIpv4, env.PORT);
    const proxyLanUrlList = effectiveProxyEnabled()
      ? httpUrlsForIpv4Port(lanIpv4, effectiveProxyPort())
      : null;
    const telem = getTelemetrySamplingConfig();
    const dbPathResolved = path.isAbsolute(env.DB_PATH)
      ? path.resolve(env.DB_PATH)
      : path.resolve(process.cwd(), env.DB_PATH);
    const runtime = loadServerPrefs().runtime;
    return {
      lmBaseUrl: env.LM_BASE_URL,
      hasLmToken: Boolean(effectiveLmApiToken()),
      lmApiTokenFromPrefs: lmApiTokenOverriddenByPrefs(),
      sampleIntervalMs: telem.sampleIntervalMs,
      lmPollIntervalMs: telem.lmPollIntervalMs,
      metricsJsonMaxChars: telem.metricsJsonMaxChars,
      lmsPsCacheMs: telem.lmsPsCacheMs,
      lmDashPowermetrics: telem.lmDashPowermetrics,
      lmDashPowermetricsIntervalMs: telem.lmDashPowermetricsIntervalMs,
      lmDashPowermetricsFan: telem.lmDashPowermetricsFan,
      lmDashIsmc: telem.lmDashIsmc,
      lmDashIsmcIntervalMs: telem.lmDashIsmcIntervalMs,
      lmDashMacmon: telem.lmDashMacmon,
      lmDashMacmonIntervalMs: telem.lmDashMacmonIntervalMs,
      lmDashMacmonUrl: telem.lmDashMacmonUrl ?? null,
      lmDashMacmonSampleMs: telem.lmDashMacmonSampleMs,
      lmDashMacmonPipeSamples: telem.lmDashMacmonPipeSamples,
      cacheLogIngest: telem.cacheLogIngest,
      retentionDays: telem.metricsRetentionDays,
      telemetryEnvDefaults: {
        sampleIntervalMs: env.SAMPLE_INTERVAL_MS,
        lmPollIntervalMs:
          env.LM_POLL_INTERVAL_MS != null && Number.isFinite(env.LM_POLL_INTERVAL_MS)
            ? env.LM_POLL_INTERVAL_MS
            : Math.max(env.SAMPLE_INTERVAL_MS, LM_POLL_DEFAULT_FLOOR_MS),
        metricsJsonMaxChars: env.METRICS_JSON_MAX_CHARS,
        lmsPsCacheMs: env.LMS_PS_CACHE_MS,
        lmDashPowermetrics: env.LM_DASH_POWERMETRICS,
        lmDashPowermetricsIntervalMs: env.LM_DASH_POWERMETRICS_INTERVAL_MS,
        lmDashPowermetricsFan: env.LM_DASH_POWERMETRICS_FAN,
        lmDashIsmc: env.LM_DASH_ISMC,
        lmDashIsmcIntervalMs: env.LM_DASH_ISMC_INTERVAL_MS,
        lmDashIsmcPath: env.LM_DASH_ISMC_PATH ?? null,
        lmDashMacmon: env.LM_DASH_MACMON,
        lmDashMacmonIntervalMs: env.LM_DASH_MACMON_INTERVAL_MS,
        lmDashMacmonUrl: env.LM_DASH_MACMON_URL ?? null,
        lmDashMacmonSampleMs: env.LM_DASH_MACMON_SAMPLE_MS,
        lmDashMacmonPipeSamples: env.LM_DASH_MACMON_PIPE_SAMPLES,
        retentionDays: env.METRICS_RETENTION_DAYS,
        cacheLogIngest: env.LM_DASH_CACHE_LOG_INGEST,
      },
      telemetryPrefKeys: telemetryPrefOverrideKeys(),
      dbPath: dbPathResolved,
      corsOrigin: env.CORS_ORIGIN,
      diskCheckPath: env.DISK_CHECK_PATH ?? null,
      powermetricsPath: telem.lmDashPowermetricsPath ?? null,
      macmonPath: telem.lmDashMacmonPath ?? null,
      ismcPath: telem.lmDashIsmcPath ?? null,
      lmsPath: env.LMS_PATH ?? null,
      dashboardLocalUrl: formatDashboardLocalUrl(bindHost, env.PORT),
      dashboardLanIpv4: lanIpv4,
      dashboardLanUrls,
      proxyLanUrls: proxyLanUrlList,
      proxyLocalUrl: effectiveProxyEnabled()
        ? formatDashboardLocalUrl(bindHost, effectiveProxyPort())
        : null,
      proxyEnabled: effectiveProxyEnabled(),
      proxyPort: effectiveProxyEnabled() ? effectiveProxyPort() : null,
      proxyBasicAuthEnabled: runtime?.proxyBasicAuthEnabled === true,
      proxyBasicUser: effectiveProxyBasicUser(runtime),
      proxyInboundKeyConfigured: Boolean(effectiveProxyInboundKey(runtime)),
      envProxyEnabled: env.PROXY_ENABLED,
      envProxyPort: env.PROXY_PORT ?? 8788,
      proxyEnabledOverriddenByPrefs: proxyEnabledOverriddenByPrefs(),
      requireApiKeyForReads: env.REQUIRE_API_KEY_FOR_READS,
      mutationsRequireApiKey: Boolean(env.API_KEY?.length),
      trustPrivateNetworkForApiKey: env.LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY,
      serveOnLan: loadServerPrefs().serveOnLan,
      listenHost: bindHost,
      listenPort: env.PORT,
      envHost: env.HOST,
      networkRestartPending: networkRestartPending(),
      themeMode: loadServerPrefs().themeMode,
      livePreviewMode: loadServerPrefs().livePreviewMode ?? "metadata",
      defaultLoadOptions: loadServerPrefs().defaultLoadOptions ?? null,
      recentModelKeys: loadServerPrefs().recentModelKeys ?? [],
      modelsRoot: env.LMSTUDIO_MODELS_ROOT
        ? path.resolve(env.LMSTUDIO_MODELS_ROOT.replace(/^~\//, `${os.homedir()}/`))
        : path.join(os.homedir(), ".lmstudio", "models"),
      resolvedLmsBinary: getResolvedLmsBinary(),
      liveActivityParseStride: effectiveLiveActivityParseStride(),
      chatStreamSseLineCarryMaxChars: effectiveChatStreamSseLineCarryMaxChars(),
      advancedEnvDefaults: {
        liveActivityParseStride: env.LIVE_ACTIVITY_PARSE_STRIDE,
        chatStreamSseLineCarryMaxChars: env.CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS,
      },
      advancedPrefKeys: advancedPrefOverrideKeys(),
      logLevel: env.LOG_LEVEL,
      logFile:
        env.LOG_FILE != null && String(env.LOG_FILE).trim().length > 0
          ? String(env.LOG_FILE).trim()
          : null,
    };
  });

  const networkBody = z.object({ serveOnLan: z.boolean() });

  app.post("/api/settings/network", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = networkBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    patchServerPrefs({ serveOnLan: parsed.data.serveOnLan });
    insertEvent(getDb(), "network_pref", {
      serveOnLan: parsed.data.serveOnLan,
    });
    const restartPending = networkRestartPending();
    return {
      ok: true,
      serveOnLan: parsed.data.serveOnLan,
      restartRequired: restartPending,
      message: restartPending
        ? "Restart the dashboard Node process for the new bind address to take effect."
        : "Network setting matches the running server.",
    };
  });

  const proxySettingsBody = z.object({
    followEnvironment: z.boolean().optional(),
    proxyEnabled: z.boolean().optional(),
    proxyPort: z.coerce.number().int().min(1024).max(65535).optional(),
    proxyBasicAuthEnabled: z.boolean().optional(),
    proxyBasicUser: z.string().max(256).optional(),
    proxyBasicPassword: z.string().max(512).optional(),
    proxyInboundKey: z.string().max(8192).optional(),
  });

  app.post("/api/settings/proxy", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = proxySettingsBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const { followEnvironment, proxyEnabled, proxyPort } = parsed.data;
    const rawBody = (req.body ?? {}) as Record<string, unknown>;

    if (followEnvironment) {
      patchServerPrefs({
        runtime: {
          proxyEnabled: undefined,
          proxyPort: undefined,
          proxyBasicAuthEnabled: undefined,
          proxyBasicUser: undefined,
          proxyBasicPassword: undefined,
          proxyInboundKey: undefined,
        },
      });
    } else {
      if (typeof proxyEnabled !== "boolean") {
        reply.code(400);
        return { error: "Missing proxyEnabled (or set followEnvironment: true)" };
      }
      const runtimePatch: Record<string, unknown> = {
        proxyEnabled,
        ...(proxyPort !== undefined ? { proxyPort } : {}),
      };
      if ("proxyBasicAuthEnabled" in rawBody) {
        if (typeof rawBody.proxyBasicAuthEnabled !== "boolean") {
          reply.code(400);
          return { error: "proxyBasicAuthEnabled must be boolean when provided" };
        }
        runtimePatch.proxyBasicAuthEnabled = rawBody.proxyBasicAuthEnabled;
      }
      if ("proxyBasicUser" in rawBody) {
        if (typeof rawBody.proxyBasicUser !== "string") {
          reply.code(400);
          return { error: "proxyBasicUser must be string when provided" };
        }
        const u = rawBody.proxyBasicUser.trim();
        runtimePatch.proxyBasicUser = u.length > 0 ? u : undefined;
      }
      if ("proxyBasicPassword" in rawBody) {
        if (typeof rawBody.proxyBasicPassword !== "string") {
          reply.code(400);
          return { error: "proxyBasicPassword must be string when provided" };
        }
        const p = rawBody.proxyBasicPassword;
        runtimePatch.proxyBasicPassword = p.length > 0 ? p : undefined;
      }
      if ("proxyInboundKey" in rawBody) {
        if (typeof rawBody.proxyInboundKey !== "string") {
          reply.code(400);
          return { error: "proxyInboundKey must be string when provided" };
        }
        const k = rawBody.proxyInboundKey.trim();
        runtimePatch.proxyInboundKey = k.length > 0 ? k : undefined;
      }
      patchServerPrefs({
        runtime: runtimePatch as Partial<RuntimePrefs>,
      });
    }
    await restartProxyFromPrefs();
    insertEvent(getDb(), "proxy_pref", {
      followEnvironment: Boolean(followEnvironment),
      proxyEnabled: effectiveProxyEnabled(),
      proxyPort: effectiveProxyPort(),
    });
    const bindHost = getRuntimeListenHost() ?? getListenHost();
    return {
      ok: true,
      proxyEnabled: effectiveProxyEnabled(),
      proxyPort: effectiveProxyEnabled() ? effectiveProxyPort() : null,
      proxyLocalUrl: effectiveProxyEnabled()
        ? formatDashboardLocalUrl(bindHost, effectiveProxyPort())
        : null,
    };
  });

  const lmApiTokenBody = z.object({
    followEnvironment: z.boolean().optional(),
    lmApiToken: z.string().max(8192).optional(),
  });

  app.post("/api/settings/lm-api-token", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = lmApiTokenBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const { followEnvironment, lmApiToken } = parsed.data;
    if (followEnvironment) {
      patchServerPrefs({ runtime: { lmApiToken: undefined } });
    } else if (lmApiToken !== undefined) {
      const trimmed = lmApiToken.trim();
      if (!trimmed.length) {
        patchServerPrefs({ runtime: { lmApiToken: undefined } });
      } else {
        patchServerPrefs({ runtime: { lmApiToken: trimmed } });
      }
    } else {
      reply.code(400);
      return { error: "Provide lmApiToken or followEnvironment: true" };
    }
    insertEvent(getDb(), "lm_token_pref", { cleared: Boolean(followEnvironment) });
    return {
      ok: true,
      hasLmToken: Boolean(effectiveLmApiToken()),
      lmApiTokenFromPrefs: lmApiTokenOverriddenByPrefs(),
    };
  });

  const triMode = z.enum(["off", "on", "auto"]);
  const telemetryPrefKey = z.enum([
    "sampleIntervalMs",
    "lmPollIntervalMs",
    "metricsJsonMaxChars",
    "retentionDays",
    "lmsPsCacheMs",
    "lmDashPowermetrics",
    "lmDashPowermetricsIntervalMs",
    "lmDashPowermetricsFan",
    "lmDashMacmon",
    "lmDashMacmonIntervalMs",
    "lmDashMacmonSampleMs",
    "lmDashMacmonPipeSamples",
    "lmDashMacmonUrl",
    "cacheLogIngest",
  ]);
  const telemetrySettingsBody = z.object({
    resetToEnvironment: z.boolean().optional(),
    clearTelemetryKeys: z.array(telemetryPrefKey).max(32).optional(),
    sampleIntervalMs: z.coerce.number().min(500).max(60000).optional(),
    lmPollIntervalMs: z.coerce.number().min(500).max(600_000).nullable().optional(),
    metricsJsonMaxChars: z.coerce.number().min(2048).max(2_000_000).optional(),
    retentionDays: z.coerce.number().min(1).max(3650).optional(),
    lmsPsCacheMs: z.coerce.number().min(0).max(120_000).optional(),
    lmDashPowermetrics: triMode.optional(),
    lmDashPowermetricsIntervalMs: z.coerce.number().min(5000).max(300_000).optional(),
    lmDashPowermetricsFan: triMode.optional(),
    lmDashMacmon: triMode.optional(),
    lmDashMacmonIntervalMs: z.coerce.number().min(2000).max(120_000).optional(),
    lmDashMacmonSampleMs: z.coerce.number().min(200).max(5000).optional(),
    lmDashMacmonPipeSamples: z.coerce.number().min(1).max(12).optional(),
    lmDashMacmonUrl: z.union([z.string().url(), z.literal(""), z.null()]).optional(),
    cacheLogIngest: z.boolean().optional(),
  });

  app.post("/api/settings/telemetry", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = telemetrySettingsBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const d = parsed.data;
    if (d.resetToEnvironment) {
      clearTelemetryPrefs();
      insertEvent(getDb(), "telemetry_pref", { reset: true });
      const t = getTelemetrySamplingConfig();
      syncCacheLogIngestWithEffective();
      syncModelCompletionLogIngestWithEffective();
      return {
        ok: true,
        telemetry: t,
        telemetryPrefKeys: telemetryPrefOverrideKeys(),
      };
    }
    const patch: Partial<TelemetryPrefs> = {};
    if (d.sampleIntervalMs !== undefined) patch.sampleIntervalMs = d.sampleIntervalMs;
    if (d.lmPollIntervalMs !== undefined) {
      patch.lmPollIntervalMs = d.lmPollIntervalMs === null ? undefined : d.lmPollIntervalMs;
    }
    if (d.metricsJsonMaxChars !== undefined) patch.metricsJsonMaxChars = d.metricsJsonMaxChars;
    if (d.retentionDays !== undefined) patch.retentionDays = d.retentionDays;
    if (d.lmsPsCacheMs !== undefined) patch.lmsPsCacheMs = d.lmsPsCacheMs;
    if (d.lmDashPowermetrics !== undefined) patch.lmDashPowermetrics = d.lmDashPowermetrics;
    if (d.lmDashPowermetricsIntervalMs !== undefined) {
      patch.lmDashPowermetricsIntervalMs = d.lmDashPowermetricsIntervalMs;
    }
    if (d.lmDashPowermetricsFan !== undefined) patch.lmDashPowermetricsFan = d.lmDashPowermetricsFan;
    if (d.lmDashMacmon !== undefined) patch.lmDashMacmon = d.lmDashMacmon;
    if (d.lmDashMacmonIntervalMs !== undefined) patch.lmDashMacmonIntervalMs = d.lmDashMacmonIntervalMs;
    if (d.lmDashMacmonSampleMs !== undefined) patch.lmDashMacmonSampleMs = d.lmDashMacmonSampleMs;
    if (d.lmDashMacmonPipeSamples !== undefined) patch.lmDashMacmonPipeSamples = d.lmDashMacmonPipeSamples;
    if (d.lmDashMacmonUrl !== undefined) {
      if (d.lmDashMacmonUrl === null || d.lmDashMacmonUrl === "") patch.lmDashMacmonUrl = undefined;
      else patch.lmDashMacmonUrl = d.lmDashMacmonUrl;
    }
    if (d.cacheLogIngest !== undefined) patch.cacheLogIngest = d.cacheLogIngest;
    if (d.clearTelemetryKeys?.length) {
      for (const k of d.clearTelemetryKeys) {
        (patch as Record<keyof TelemetryPrefs, unknown>)[k] = undefined;
      }
    }
    if (Object.keys(patch).length === 0) {
      reply.code(400);
      return { error: "Provide at least one field to update, or resetToEnvironment: true" };
    }
    const err = validateTelemetryPrefPatch(patch);
    if (err) {
      reply.code(400);
      return { error: err };
    }
    patchServerPrefs({ telemetry: patch });
    insertEvent(getDb(), "telemetry_pref", patch);
    syncCacheLogIngestWithEffective();
    syncModelCompletionLogIngestWithEffective();
    const t = getTelemetrySamplingConfig();
    return {
      ok: true,
      telemetry: t,
      telemetryPrefKeys: telemetryPrefOverrideKeys(),
    };
  });

  const advancedPrefKey = z.enum(["liveActivityParseStride", "chatStreamSseLineCarryMaxChars"]);
  const advancedSettingsBody = z.object({
    resetToEnvironment: z.boolean().optional(),
    clearAdvancedKeys: z.array(advancedPrefKey).max(8).optional(),
    liveActivityParseStride: z.coerce.number().int().min(1).max(32).optional(),
    chatStreamSseLineCarryMaxChars: z.coerce.number().int().min(4096).max(2_097_152).optional(),
  });

  app.post("/api/settings/advanced", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = advancedSettingsBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const d = parsed.data;
    if (d.resetToEnvironment) {
      clearAdvancedPrefs();
      insertEvent(getDb(), "advanced_pref", { reset: true });
      return {
        ok: true,
        liveActivityParseStride: effectiveLiveActivityParseStride(),
        chatStreamSseLineCarryMaxChars: effectiveChatStreamSseLineCarryMaxChars(),
        advancedPrefKeys: advancedPrefOverrideKeys(),
      };
    }
    const patch: Partial<AdvancedPrefs> = {};
    if (d.liveActivityParseStride !== undefined) patch.liveActivityParseStride = d.liveActivityParseStride;
    if (d.chatStreamSseLineCarryMaxChars !== undefined) {
      patch.chatStreamSseLineCarryMaxChars = d.chatStreamSseLineCarryMaxChars;
    }
    if (d.clearAdvancedKeys?.length) {
      for (const k of d.clearAdvancedKeys) {
        (patch as Record<keyof AdvancedPrefs, unknown>)[k] = undefined;
      }
    }
    if (Object.keys(patch).length === 0) {
      reply.code(400);
      return { error: "Provide at least one field to update, or resetToEnvironment: true" };
    }
    patchServerPrefs({ advanced: patch });
    insertEvent(getDb(), "advanced_pref", patch);
    return {
      ok: true,
      liveActivityParseStride: effectiveLiveActivityParseStride(),
      chatStreamSseLineCarryMaxChars: effectiveChatStreamSseLineCarryMaxChars(),
      advancedPrefKeys: advancedPrefOverrideKeys(),
    };
  });

  const clearApplicationMemoryBody = z.object({
    confirm: z.literal(CLEAR_APPLICATION_MEMORY_CONFIRM),
  });

  app.post("/api/settings/clear-application-memory", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = clearApplicationMemoryBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return {
        error:
          'Body must be `{ "confirm": "DELETE ALL DASHBOARD DATA" }` exactly (plus write auth).',
      };
    }
    const { clearedTables } = wipeApplicationMemory();
    return { ok: true, clearedTables };
  });

  app.get("/api/settings/appearance", async () => ({
    themeMode: loadServerPrefs().themeMode,
  }));

  const appearanceBody = z.object({
    themeMode: z.enum(["system", "light", "dark"]),
  });

  app.post("/api/settings/appearance", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = appearanceBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const prefs = patchServerPrefs({ themeMode: parsed.data.themeMode });
    insertEvent(getDb(), "appearance_pref", { themeMode: prefs.themeMode });
    return { ok: true, themeMode: prefs.themeMode };
  });

  const livePreviewBody = z.object({
    livePreviewMode: z.enum(["off", "metadata", "redacted", "full"]),
  });

  app.post("/api/settings/live-preview", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = livePreviewBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const prefs = patchServerPrefs({ livePreviewMode: parsed.data.livePreviewMode });
    insertEvent(getDb(), "live_preview_pref", { mode: prefs.livePreviewMode });
    return { ok: true, livePreviewMode: prefs.livePreviewMode };
  });

  const modelDefaultsBody = z.object({
    defaultLoadOptions: z
      .object({
        gpu: z.string().optional(),
        contextLength: z.number().optional(),
        contextLengthMin: z.number().optional(),
        contextLengthMax: z.number().optional(),
        parallel: z.number().optional(),
        ttl: z.number().optional(),
        identifier: z.string().optional(),
      })
      .optional(),
    recentModelKeys: z.array(z.string()).max(32).optional(),
  });

  app.post("/api/settings/model-defaults", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = modelDefaultsBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const prefs = patchServerPrefs({
      defaultLoadOptions: parsed.data.defaultLoadOptions ?? undefined,
      recentModelKeys: parsed.data.recentModelKeys ?? undefined,
    });
    insertEvent(getDb(), "model_defaults_pref", {});
    return { ok: true, defaultLoadOptions: prefs.defaultLoadOptions, recentModelKeys: prefs.recentModelKeys };
  });

  const removeDownloadBody = z.object({ absolutePath: z.string().min(1) });

  app.post("/api/models/remove-download", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = removeDownloadBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const root =
      env.LMSTUDIO_MODELS_ROOT != null && env.LMSTUDIO_MODELS_ROOT.trim().length > 0
        ? path.resolve(env.LMSTUDIO_MODELS_ROOT.replace(/^~\//, `${os.homedir()}/`))
        : path.join(os.homedir(), ".lmstudio", "models");
    let realRoot = root;
    try {
      realRoot = fs.realpathSync.native(root);
    } catch {
      // Fall back to the configured root path so safety checks still reject outside paths.
    }
    const candidates = enumerateModelRemoveCandidates(realRoot, parsed.data.absolutePath);
    const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
    let realTarget: string | undefined;
    let sawResolvedOutsideRoot = false;
    for (const candidate of candidates) {
      const normalizedCandidate = path.resolve(candidate);
      const lexicallyInside =
        normalizedCandidate === realRoot || normalizedCandidate.startsWith(prefix);
      if (!lexicallyInside) sawResolvedOutsideRoot = true;
      let resolved: string;
      try {
        resolved = fs.realpathSync.native(candidate);
      } catch {
        continue;
      }
      if (resolved !== realRoot && !resolved.startsWith(prefix)) {
        sawResolvedOutsideRoot = true;
        continue;
      }
      realTarget = resolved;
      break;
    }
    if (realTarget == null) {
      reply.code(sawResolvedOutsideRoot ? 403 : 400);
      return {
        error: sawResolvedOutsideRoot
          ? "Path is outside the configured models directory"
          : "Path not found or inaccessible",
      };
    }
    try {
      const st = fs.statSync(realTarget);
      if (st.isDirectory()) fs.rmSync(realTarget, { recursive: true, force: true });
      else fs.unlinkSync(realTarget);
    } catch (e) {
      reply.code(500);
      return { error: toErrMessage(e) };
    }
    insertEvent(getDb(), "model_removed", { path: realTarget });
    return { ok: true, removed: realTarget };
  });

  app.get("/api/lm/v0/models", async (req, reply) => {
    assertReadAuth(req);
    const raw = await fetchLmStudioV0ModelsRaw();
    if (!raw.ok) {
      reply.code(502);
      return {
        error: raw.text,
        lmBaseUrl: env.LM_BASE_URL,
        ids: [] as string[],
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.text) as unknown;
    } catch {
      reply.code(502);
      return {
        error: "LM Studio returned non-JSON from /api/v0/models",
        lmBaseUrl: env.LM_BASE_URL,
        ids: [] as string[],
      };
    }
    const ids = extractLmStudioOpenAiModelIds(parsed);
    return { data: parsed, ids, lmBaseUrl: env.LM_BASE_URL };
  });

  app.get("/api/lms/ls", async (req, reply) => {
    assertReadAuth(req);
    try {
      const data = await lmsLsJson();
      return { data };
    } catch (e) {
      const msg = toErrMessage(e);
      insertEvent(getDb(), "lms_error", { route: "ls", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/ps", async (req, reply) => {
    assertReadAuth(req);
    try {
      const data = await lmsPsJson();
      return { data };
    } catch (e) {
      const msg = toErrMessage(e);
      insertEvent(getDb(), "lms_error", { route: "ps", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/server/status", async (req, reply) => {
    assertReadAuth(req);
    try {
      const text = await lmsServerStatus();
      return { text };
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/server/start", async (req, reply) => {
    assertWriteAuth(req);
    try {
      const res = await lmsServerStart();
      insertEvent(getDb(), "server_start", {
        code: res.code,
        stderr: res.stderr?.slice(0, 4000),
      });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = toErrMessage(e);
      insertEvent(getDb(), "lms_error", { route: "server/start", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/server/stop", async (req, reply) => {
    assertWriteAuth(req);
    try {
      const res = await lmsServerStop();
      insertEvent(getDb(), "server_stop", {
        code: res.code,
        stderr: res.stderr?.slice(0, 4000),
      });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = toErrMessage(e);
      insertEvent(getDb(), "lms_error", { route: "server/stop", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/load", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = loadBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const b = parsed.data;
    try {
      const res = await lmsLoad(b.modelKey, {
        gpu: b.gpu,
        contextLength: b.contextLength,
        parallel: b.parallel,
        ttl: b.ttl,
        identifier: b.identifier,
        estimateOnly: b.estimateOnly,
        yes: true,
      });
      insertEvent(getDb(), "load", {
        modelKey: b.modelKey,
        code: res.code,
        estimateOnly: b.estimateOnly,
      });
      if (res.code !== 0) {
        insertEvent(getDb(), "lms_error", {
          route: "load",
          message: res.stderr || res.stdout,
        });
        reply.code(500);
      }
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = toErrMessage(e);
      insertEvent(getDb(), "lms_error", { route: "load", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/unload", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = unloadBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const b = parsed.data;
    try {
      const res = await lmsUnload(b.modelKey, b.all);
      insertEvent(getDb(), "unload", {
        modelKey: b.modelKey,
        all: b.all,
        code: res.code,
      });
      if (res.code !== 0) {
        reply.code(500);
      }
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/load-estimate", async (req, reply) => {
    assertReadAuth(req);
    const q = z.object({ modelKey: z.string().min(1) }).safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    try {
      const args = buildLoadArgs(q.data.modelKey, { estimateOnly: true, yes: true });
      const res = await runLms(args, { timeoutMs: 120_000 });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/metrics/latest", async (req, reply) => {
    assertReadAuth(req);
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, ts, cpu_percent, cpu_perf_percent, cpu_eff_percent, mem_used_bytes, mem_total_bytes, disk_free_bytes,
                disk_total_bytes, disk_path, net_rx_bps, net_tx_bps, gpu_util, gpu_fan_speed, gpu_fan_unit,
                power_platform_watts, power_cpu_watts, power_gpu_watts,
                hw_cpu_temp_c, hw_gpu_temp_c,
                gpu_mem_used_bytes, gpu_mem_total_bytes,
                gpus_json, gpu_count, total_gpu_vram_used_bytes, total_gpu_vram_total_bytes,
                total_gpu_power_watts, avg_gpu_temp_c, gpu_controllers_json,
                batt_power_in_w, batt_power_out_w,
                primary_loaded_model, loaded_model_count, active_models_json, lm_api_ok
         FROM metric_samples ORDER BY ts DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;
    return { row: row ? attachGpuFields(row) : null };
  });

  app.get("/api/metrics/samples", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        limit: z.coerce.number().min(1).max(5000).default(2000),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, ts, cpu_percent, cpu_perf_percent, cpu_eff_percent, mem_used_bytes, mem_total_bytes, disk_free_bytes,
                disk_total_bytes, disk_path, net_rx_bps, net_tx_bps, gpu_util, gpu_fan_speed, gpu_fan_unit,
                power_platform_watts, power_cpu_watts, power_gpu_watts,
                hw_cpu_temp_c, hw_gpu_temp_c,
                gpu_mem_used_bytes, gpu_mem_total_bytes,
                gpus_json, gpu_count, total_gpu_vram_used_bytes, total_gpu_vram_total_bytes,
                total_gpu_power_watts, avg_gpu_temp_c, gpu_controllers_json,
                batt_power_in_w, batt_power_out_w,
                primary_loaded_model, loaded_model_count, active_models_json, lm_api_ok
         FROM metric_samples WHERE ts >= ? AND ts <= ? ORDER BY ts ASC LIMIT ?`
      )
      .all(from, to, limit) as Record<string, unknown>[];
    return { rows: rows.map(attachGpuFields) };
  });

  app.get("/api/metrics/chart", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        maxPoints: z.coerce.number().min(32).max(1200).default(480),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, maxPoints } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           AVG(cpu_percent) AS cpu_percent,
           AVG(cpu_perf_percent) AS cpu_perf_percent,
           AVG(cpu_eff_percent) AS cpu_eff_percent,
           AVG(mem_used_bytes) AS mem_used_bytes,
           AVG(mem_total_bytes) AS mem_total_bytes,
           AVG(net_rx_bps) AS net_rx_bps,
           AVG(net_tx_bps) AS net_tx_bps,
           AVG(disk_free_bytes) AS disk_free_bytes,
           AVG(disk_total_bytes) AS disk_total_bytes,
           AVG(gpu_util) AS gpu_util,
           AVG(gpu_fan_speed) AS gpu_fan_speed,
           MAX(gpu_fan_unit) AS gpu_fan_unit,
           AVG(power_platform_watts) AS power_platform_watts,
           AVG(power_cpu_watts) AS power_cpu_watts,
           AVG(power_gpu_watts) AS power_gpu_watts,
           AVG(hw_cpu_temp_c) AS hw_cpu_temp_c,
           AVG(hw_gpu_temp_c) AS hw_gpu_temp_c,
           AVG(gpu_mem_used_bytes) AS gpu_mem_used_bytes,
           AVG(gpu_mem_total_bytes) AS gpu_mem_total_bytes,
           AVG(batt_power_in_w) AS batt_power_in_w,
           AVG(batt_power_out_w) AS batt_power_out_w,
           MIN(lm_api_ok) AS lm_api_ok
         FROM metric_samples
         WHERE ts >= ? AND ts <= ?
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(from, bucketMs, bucketMs, from, from, to);
    const tokenBuckets = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COUNT(*) AS observation_n,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COALESCE(MAX(tps), 0) AS max_tps
         FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND ingest_channel = 'lms_log'
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(from, bucketMs, bucketMs, from, from, to);
    const topModels = db
      .prepare(
        `SELECT
           model,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND model IS NOT NULL AND TRIM(model) != ''
           AND ingest_channel = 'lms_log'
         GROUP BY model
         ORDER BY completion_tokens DESC
         LIMIT 12`
      )
      .all(from, to);
    return { bucketMs, rows, tokenBuckets, topModels };
  });

  app.get("/api/metrics/completions", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        limit: z.coerce.number().min(1).max(5000).default(1000),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, ingest_channel
         FROM completion_observations WHERE ts >= ? AND ts <= ? AND ingest_channel = 'lms_log' ORDER BY ts DESC LIMIT ?`
      )
      .all(from, to, limit);
    return { rows };
  });

  app.get("/api/metrics/summary", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    const db = getDb();
    const agg = db
      .prepare(
        `SELECT
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps
         FROM completion_observations WHERE ts >= ? AND ts <= ? AND ingest_channel = 'lms_log'`
      )
      .get(from, to) as {
        n: number;
        prompt_tokens: number;
        completion_tokens: number;
        avg_tps: number;
      };
    const errors = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts <= ? AND type = 'http_error'`
      )
      .get(from, to) as { c: number };
    return { ...agg, http_errors: errors.c };
  });

  app.get("/api/metrics/rollups", async (req, reply) => {
    assertReadAuth(req);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT day, prompt_tokens, completion_tokens, completion_count, http_errors, lms_errors
         FROM rollups_daily ORDER BY day DESC LIMIT 400`
      )
      .all();
    return { rows };
  });

  app.get("/api/hf/models/search", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        q: z.string().min(1).max(160),
        limit: z.coerce.number().int().min(1).max(30).optional().default(15),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { q: search, limit } = q.data;
    const url = `https://huggingface.co/api/models?search=${encodeURIComponent(search)}&limit=${limit}`;
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const text = await res.text();
      if (!res.ok) {
        reply.code(res.status);
        return { error: text.slice(0, 2000) };
      }
      const raw = JSON.parse(text) as unknown;
      if (!Array.isArray(raw)) {
        reply.code(502);
        return { error: "Unexpected Hugging Face response" };
      }
      const models = raw
        .map((row) => {
          if (!row || typeof row !== "object") return null;
          const o = row as Record<string, unknown>;
          const id = typeof o.id === "string" ? o.id : typeof o.modelId === "string" ? o.modelId : "";
          if (!id) return null;
          return {
            id,
            pipeline_tag: typeof o.pipeline_tag === "string" ? o.pipeline_tag : undefined,
            likes: typeof o.likes === "number" ? o.likes : undefined,
            downloads: typeof o.downloads === "number" ? o.downloads : undefined,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x != null);
      return { models };
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/hf/model", async (req, reply) => {
    assertReadAuth(req);
    const q = z.object({ id: z.string().min(1) }).safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const hfId = encodeURIComponent(q.data.id);
    const url = `https://huggingface.co/api/models/${hfId}`;
    try {
      const res = await fetch(url);
      const text = await res.text();
      if (!res.ok) {
        reply.code(res.status);
        return { error: text.slice(0, 2000) };
      }
      return JSON.parse(text) as unknown;
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/hf/models/resolve", async (req, reply) => {
    assertReadAuth(req);
    const body = z
      .object({
        ids: z.array(z.string().min(1)).max(32),
      })
      .safeParse(req.body);
    if (!body.success) {
      reply.code(400);
      return { error: body.error.flatten() };
    }
    const results = await resolveHfModelIds(body.data.ids);
    return { results };
  });

  app.post("/api/hf/models/context-bounds", async (req, reply) => {
    assertReadAuth(req);
    const body = z.object({ id: z.string().min(1) }).safeParse(req.body);
    if (!body.success) {
      reply.code(400);
      return { error: body.error.flatten() };
    }
    try {
      const bounds = await resolveHfContextBounds(body.data.id);
      return bounds ? { bounds } : { bounds: null };
    } catch (e) {
      const msg = toErrMessage(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lm/chat-test", async (req, reply) => {
    assertWriteAuth(req);
    const body = z
      .object({
        model: z.string().min(1),
        message: z.string().min(1).default("Say OK in one word."),
        max_tokens: z.number().int().positive().max(512).default(16),
      })
      .safeParse(req.body);
    if (!body.success) {
      reply.code(400);
      return { error: body.error.flatten() };
    }
    const url = new URL("/api/v0/chat/completions", env.LM_BASE_URL).toString();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const token = effectiveLmApiToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const payload = {
      model: body.data.model,
      messages: [{ role: "user", content: body.data.message }],
      temperature: 0.1,
      max_tokens: body.data.max_tokens,
      stream: false,
    };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = null;
      }
      if (!res.ok) {
        insertEvent(getDb(), "http_error", {
          path: "chat-test",
          status: res.status,
          text: text.slice(0, 2000),
        });
        reply.code(res.status);
      }
      return { status: res.status, body: json ?? text };
    } catch (e) {
      const raw = toErrMessage(e);
      insertEvent(getDb(), "http_error", { path: "chat-test", message: raw });
      reply.code(502);
      return { error: upstreamLmConnectionHint(env.LM_BASE_URL, e) };
    }
  });

  app.get("/api/chat/sessions", async (req) => {
    assertReadAuth(req);
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(80) })
      .safeParse(req.query);
    const limit = q.success ? q.data.limit : 80;
    const db = getDb();
    const threads = db
      .prepare(
        `SELECT
           'thread' AS kind,
           conversation_id AS id,
           MAX(ts) AS last_ts,
           COUNT(*) AS turn_count,
           (SELECT model FROM chat_turn_snapshots s2
            WHERE s2.conversation_id = s.conversation_id
            ORDER BY s2.ts DESC LIMIT 1) AS model
         FROM chat_turn_snapshots s
         GROUP BY conversation_id`
      )
      .all() as {
        kind: string;
        id: string;
        last_ts: number;
        turn_count: number;
        model: string | null;
      }[];
    const lm = db
      .prepare(
        `SELECT
           'lm' AS kind,
           TRIM(lm_studio_session_id) AS id,
           MAX(ts) AS last_ts,
           COUNT(*) AS turn_count,
           (SELECT model FROM completion_observations o2
            WHERE TRIM(o2.lm_studio_session_id) = TRIM(o.lm_studio_session_id)
              AND o2.ingest_channel = 'lms_log'
              AND (
                o2.conversation_id IS NULL
                OR TRIM(o2.conversation_id) = ''
                OR TRIM(o2.conversation_id) = TRIM(o2.lm_studio_session_id)
              )
            ORDER BY o2.ts DESC LIMIT 1) AS model
         FROM completion_observations o
         WHERE o.ingest_channel = 'lms_log'
           AND o.lm_studio_session_id IS NOT NULL AND TRIM(o.lm_studio_session_id) != ''
           AND (
             o.conversation_id IS NULL
             OR TRIM(o.conversation_id) = ''
             OR TRIM(o.conversation_id) = TRIM(o.lm_studio_session_id)
           )
         GROUP BY TRIM(lm_studio_session_id)`
      )
      .all() as {
        kind: string;
        id: string;
        last_ts: number;
        turn_count: number;
        model: string | null;
      }[];
    const proxyThreads = db
      .prepare(
        `SELECT
           'proxy' AS kind,
           TRIM(conversation_id) AS id,
           MAX(ts) AS last_ts,
           COUNT(*) AS turn_count,
           (SELECT model FROM completion_observations o2
            WHERE TRIM(o2.conversation_id) = TRIM(o.conversation_id)
              AND o2.ingest_channel = 'lms_log'
            ORDER BY o2.ts DESC LIMIT 1) AS model
         FROM completion_observations o
         WHERE o.ingest_channel = 'lms_log'
           AND o.conversation_id IS NOT NULL
           AND TRIM(o.conversation_id) != ''
           AND TRIM(o.conversation_id) != TRIM(COALESCE(o.lm_studio_session_id, ''))
           AND NOT EXISTS (
             SELECT 1 FROM chat_turn_snapshots s
             WHERE TRIM(s.conversation_id) = TRIM(o.conversation_id)
           )
         GROUP BY TRIM(conversation_id)`
      )
      .all() as {
        kind: string;
        id: string;
        last_ts: number;
        turn_count: number;
        model: string | null;
      }[];
    const sessions = [...threads, ...lm, ...proxyThreads]
      .sort((a, b) => Number(b.last_ts) - Number(a.last_ts))
      .slice(0, limit);
    return { sessions };
  });

  const chatSessionDetailQuery = z.object({
    kind: z.enum(["thread", "lm", "proxy"]),
    id: z.string().min(1).max(2048),
  });

  app.get("/api/chat/session", async (req, reply) => {
    assertReadAuth(req);
    const q = chatSessionDetailQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { kind, id } = q.data;
    const db = getDb();
    if (kind === "thread") {
      const turns = db
        .prepare(
          `SELECT id, ts, model, messages_json, assistant_text, prompt_tokens, completion_tokens, tps, prompt_cached_tokens
           FROM chat_turn_snapshots WHERE conversation_id = ? ORDER BY ts ASC`
        )
        .all(id.trim()) as {
          id: number;
          ts: number;
          model: string | null;
          messages_json: string;
          assistant_text: string;
          prompt_tokens: number | null;
          completion_tokens: number | null;
          tps: number | null;
          prompt_cached_tokens: number | null;
        }[];
      return { kind, id: id.trim(), turns, completions: [] };
    }
    if (kind === "proxy") {
      const completions = db
        .prepare(
          `SELECT id, ts, model, prompt_tokens, completion_tokens, tps, path, conversation_id, lm_studio_session_id,
                  stream_elapsed_ms, time_to_first_token_ms, prompt_cached_tokens, ingest_channel
         FROM completion_observations
         WHERE TRIM(conversation_id) = ?
           AND ingest_channel = 'lms_log'
         ORDER BY ts ASC`
        )
        .all(id.trim());
      return { kind, id: id.trim(), turns: [] as unknown[], completions };
    }
    const completions = db
      .prepare(
        `SELECT id, ts, model, prompt_tokens, completion_tokens, tps, path, conversation_id, lm_studio_session_id,
                stream_elapsed_ms, time_to_first_token_ms, prompt_cached_tokens, ingest_channel
         FROM completion_observations
         WHERE TRIM(lm_studio_session_id) = ?
           AND ingest_channel = 'lms_log'
           AND (
             conversation_id IS NULL
             OR TRIM(conversation_id) = ''
             OR TRIM(conversation_id) = TRIM(lm_studio_session_id)
           )
         ORDER BY ts ASC`
      )
      .all(id.trim());
    return { kind, id: id.trim(), turns: [] as unknown[], completions };
  });

  const chatMsgSchema = z.object({
    role: z.enum(["user", "assistant", "system"]),
    content: z.string().max(96_000),
  });

  app.post("/api/lm/chat-stream", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = z
      .object({
        model: z.string().min(1),
        messages: z.array(chatMsgSchema).min(1).max(100),
        max_tokens: z.number().int().positive().max(8192).optional(),
        temperature: z.number().min(0).max(2).optional(),
        conversation_id: z.string().min(8).max(128).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const { model, messages, max_tokens, temperature, conversation_id } = parsed.data;
    const url = new URL("/api/v0/chat/completions", env.LM_BASE_URL).toString();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const token = effectiveLmApiToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const payload = {
      model,
      messages,
      stream: true,
      /** OpenAI-compatible: ask LM Studio to emit a final SSE chunk with `usage` (for transcript snapshot token fields). */
      stream_options: { include_usage: true },
      temperature: temperature ?? 0.7,
      max_tokens: max_tokens ?? 512,
    };
    let upstream: Response;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (e) {
      const raw = toErrMessage(e);
      insertEvent(getDb(), "http_error", { path: "chat-stream", message: raw });
      reply.code(502);
      return { error: upstreamLmConnectionHint(env.LM_BASE_URL, e) };
    }
    const ct = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text();
      insertEvent(getDb(), "http_error", {
        path: "chat-stream",
        status: upstream.status,
        text: text.slice(0, 2000),
      });
      reply.code(upstream.status);
      try {
        return JSON.parse(text) as Record<string, unknown>;
      } catch {
        return { error: text.slice(0, 500) };
      }
    }
    reply
      .code(upstream.status)
      .header(
        "Content-Type",
        ct.toLowerCase().includes("event-stream") ? ct : "text/event-stream; charset=utf-8"
      )
      .header("Cache-Control", "no-cache")
      .header("Connection", "keep-alive");
    const pass = new PassThrough();
    const status = upstream.status;
    const streamT0 = Date.now();
    const ttftCarry: SseLineCarry = { buf: "" };
    let firstTokenRelMs: number | null = null;
    const rollup = emptySseRollupState();
    const sseBuf: SseUtf8LineBuffer = { carry: "" };
    const nodeIn = Readable.fromWeb(
      upstream.body as import("stream/web").ReadableStream<Uint8Array>
    );
    const flushSseLines = (chunkUtf8: string): void => {
      const maxCarry = effectiveChatStreamSseLineCarryMaxChars();
      appendUtf8ChunkEmitCompleteLines(sseBuf, chunkUtf8, maxCarry, (line) => {
        if (line.startsWith("data: ")) {
          ingestSseDataLineIntoRollup(line, rollup, { collectAssistant: true });
        }
      });
    };
    nodeIn.on("data", (c: Buffer) => {
      pass.write(c);
      const chunkUtf8 = c.toString("utf8");
      if (
        firstTokenRelMs == null &&
        consumeSseUtf8ForFirstStreamedToken(ttftCarry, chunkUtf8)
      ) {
        firstTokenRelMs = Date.now() - streamT0;
      }
      flushSseLines(chunkUtf8);
    });
    nodeIn.on("end", () => {
      if (sseBuf.carry.startsWith("data: ")) {
        ingestSseDataLineIntoRollup(sseBuf.carry, rollup, { collectAssistant: true });
      }
      const elapsed = Date.now() - streamT0;
      const cid = conversation_id?.trim();
      if (cid && status >= 200 && status < 300) {
        try {
          const assistantText = rollup.assistantParts.join("");
          const mj = JSON.stringify(messages);
          const capped =
            mj.length > 400_000 ? `${mj.slice(0, 400_000)}\n\n/*…truncated…*/` : mj;
          const capA =
            assistantText.length > 500_000
              ? `${assistantText.slice(0, 500_000)}\n\n/*…truncated…*/`
              : assistantText;
          const pu = parsedUsageFromRollup(rollup);
          const merged = pu ? withFallbackStreamTps(pu, elapsed) : null;
          const promptCached =
            merged?.prompt_cached_tokens != null &&
              Number.isFinite(merged.prompt_cached_tokens)
              ? Math.max(0, Math.floor(merged.prompt_cached_tokens))
              : null;
          insertChatTurnSnapshot(getDb(), {
            ts: Date.now(),
            conversation_id: cid,
            model,
            messages_json: capped,
            assistant_text: capA,
            prompt_tokens: merged?.prompt_tokens ?? null,
            completion_tokens: merged?.completion_tokens ?? null,
            tps:
              merged?.tps != null && Number.isFinite(merged.tps) ? merged.tps : null,
            prompt_cached_tokens: promptCached,
          });
        } catch (e) {
          insertEvent(getDb(), "chat_turn_snapshot_failed", {
            conversation_id: cid,
            message: toErrMessage(e),
          });
        }
      }
      pass.end();
    });
    nodeIn.on("error", (err: Error) => {
      insertEvent(getDb(), "http_error", {
        path: "chat-stream-upstream",
        message: err.message,
      });
      pass.destroy(err);
    });
    req.raw.on("close", () => {
      if (!nodeIn.destroyed) nodeIn.destroy();
    });
    return reply.send(pass);
  });

  app.get("/api/downloads/stream", async (req, reply) => {
    assertWriteAuth(req);
    const q = z
      .object({
        name: z.string().min(1),
        mlx: z.enum(["true", "false"]).optional(),
        gguf: z.enum(["true", "false"]).optional(),
        minFreeGb: z.coerce.number().nonnegative().optional(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { name, minFreeGb } = q.data;
    const mlx = q.data.mlx === "true";
    const gguf = q.data.gguf === "true";

    if (minFreeGb != null) {
      const si = await import("systeminformation");
      const fsSizes = await si.fsSize();
      const diskPath = env.DISK_CHECK_PATH || "/";
      const match = fsSizes.find(
        (f) => f.mount === diskPath || f.mount.startsWith(diskPath)
      );
      const freeGb = (match?.available ?? fsSizes[0]?.available ?? 0) / 1e9;
      if (freeGb < minFreeGb) {
        reply.code(400);
        return {
          error: `Insufficient disk space: ${freeGb.toFixed(2)} GiB free, required ${minFreeGb} GiB`,
        };
      }
    }

    const stream = new PassThrough();
    reply
      .header("Content-Type", "text/event-stream")
      .header("Cache-Control", "no-cache")
      .header("Connection", "keep-alive");

    const send = (event: string, data: unknown) => {
      stream.write(`event: ${event}\n`);
      stream.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    void (async () => {
      try {
        send("start", { name, mlx, gguf });
        const result = await streamLmsGet(
          name,
          { yes: true, mlx, gguf },
          {
            onStdout: (chunk) => send("stdout", { chunk }),
            onStderr: (chunk) => send("stderr", { chunk }),
          }
        );
        insertEvent(getDb(), "download_finished", {
          name,
          code: result.code,
        });
        send("done", { code: result.code });
      } catch (e) {
        const msg = toErrMessage(e);
        insertEvent(getDb(), "lms_error", { route: "get/stream", message: msg });
        send("error", { message: msg });
      } finally {
        stream.end();
      }
    })();

    return reply.send(stream);
  });

  app.get("/api/lms/logs/stream", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        source: z.string().optional(),
        filter: z.string().optional(),
        json: z.enum(["true", "false"]).optional(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const child = spawnLmsLogStream({
      source: q.data.source,
      filter: q.data.filter,
      jsonLines: q.data.json === "true",
    });
    const stream = new PassThrough();
    reply
      .header("Content-Type", "text/event-stream")
      .header("Cache-Control", "no-cache")
      .header("Connection", "keep-alive");
    const sendLine = (channel: "stdout" | "stderr", line: string) => {
      stream.write(`event: ${channel}\n`);
      stream.write(`data: ${JSON.stringify({ line })}\n\n`);
    };
    let outBuf = "";
    let errBuf = "";
    child.stdout?.on("data", (d: Buffer) => {
      outBuf += d.toString("utf8");
      let idx: number;
      while ((idx = outBuf.indexOf("\n")) >= 0) {
        const line = outBuf.slice(0, idx);
        outBuf = outBuf.slice(idx + 1);
        sendLine("stdout", line);
      }
    });
    child.stderr?.on("data", (d: Buffer) => {
      errBuf += d.toString("utf8");
      let idx: number;
      while ((idx = errBuf.indexOf("\n")) >= 0) {
        const line = errBuf.slice(0, idx);
        errBuf = errBuf.slice(idx + 1);
        sendLine("stderr", line);
      }
    });
    child.on("close", () => {
      if (outBuf.length) sendLine("stdout", outBuf);
      if (errBuf.length) sendLine("stderr", errBuf);
      outBuf = "";
      errBuf = "";
      stream.end();
    });
    child.on("error", () => {
      stream.end();
    });
    req.raw.on("close", () => {
      child.kill("SIGTERM");
    });
    return reply.send(stream);
  });

  registerAnalyticsApi(app);
}
