import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp } from "./helpers/app.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

afterAll(async () => {
  await app.close();
  const { closeDb } = await import("../src/db/index.ts");
  closeDb();
});

describe("GET /api/chat/sessions", () => {
  it("lists LM session when conversation_id equals lm_studio_session_id (proxy fallback)", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const rid = `resp_vitest_fb_${Date.now()}_abcdefgh`;
    insertCompletion(getDb(), {
      model: "m-fb",
      prompt_tokens: 1,
      completion_tokens: 2,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: rid,
      lm_studio_session_id: rid,
    });
    const res = await app.inject({ method: "GET", url: "/api/chat/sessions?limit=200" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      sessions: { kind: string; id: string; turn_count: number }[];
    };
    const hit = body.sessions.find((s) => s.kind === "lm" && s.id === rid);
    expect(hit).toBeDefined();
    expect(hit?.turn_count).toBeGreaterThanOrEqual(1);
  });

  it("lists proxy thread for shared conversation_id without dashboard snapshots", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const cid = `codex-shared-${Date.now()}-abcdefgh`;
    insertCompletion(getDb(), {
      model: "m-a",
      prompt_tokens: 1,
      completion_tokens: 1,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: cid,
      lm_studio_session_id: "resp_one_vitest_abcdefgh",
    });
    insertCompletion(getDb(), {
      model: "m-b",
      prompt_tokens: 2,
      completion_tokens: 2,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: cid,
      lm_studio_session_id: "resp_two_vitest_abcdefgh",
    });
    const res = await app.inject({ method: "GET", url: "/api/chat/sessions?limit=200" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      sessions: { kind: string; id: string; turn_count: number }[];
    };
    const hit = body.sessions.find((s) => s.kind === "proxy" && s.id === cid);
    expect(hit).toBeDefined();
    expect(hit?.turn_count).toBe(2);
  });

  it("omits proxy thread when conversation_id exists in chat_turn_snapshots", async () => {
    const { getDb, insertCompletion, insertChatTurnSnapshot } = await import("../src/db/index.ts");
    const cid = `dashboard-thread-${Date.now()}-abcdefgh`;
    insertChatTurnSnapshot(getDb(), {
      ts: Date.now(),
      conversation_id: cid,
      model: "m",
      messages_json: "[]",
      assistant_text: "hi",
    });
    insertCompletion(getDb(), {
      model: "m",
      prompt_tokens: 1,
      completion_tokens: 1,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: cid,
      lm_studio_session_id: "resp_three_vitest_abcdefgh",
    });
    const res = await app.inject({ method: "GET", url: "/api/chat/sessions?limit=200" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      sessions: { kind: string; id: string }[];
    };
    expect(body.sessions.some((s) => s.kind === "proxy" && s.id === cid)).toBe(false);
    expect(body.sessions.some((s) => s.kind === "thread" && s.id === cid)).toBe(true);
  });

  it("returns prompt_cached_tokens on thread turns when stored", async () => {
    const { getDb, insertChatTurnSnapshot } = await import("../src/db/index.ts");
    const cid = `thread-cache-${Date.now()}-abcdefgh`;
    insertChatTurnSnapshot(getDb(), {
      ts: Date.now(),
      conversation_id: cid,
      model: "m",
      messages_json: "[]",
      assistant_text: "ok",
      prompt_tokens: 100,
      completion_tokens: 1,
      tps: 10,
      prompt_cached_tokens: 50,
    });
    const q = new URLSearchParams({ kind: "thread", id: cid });
    const res = await app.inject({ method: "GET", url: `/api/chat/session?${q}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      turns: { prompt_cached_tokens: number | null }[];
    };
    expect(body.turns[0]?.prompt_cached_tokens).toBe(50);
  });
});

describe("GET /api/chat/session", () => {
  it("returns completions for lm kind when conversation_id mirrors lm_studio_session_id", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const rid = `resp_vitest_detail_lm_${Date.now()}_abcdefgh`;
    insertCompletion(getDb(), {
      model: "m-d",
      prompt_tokens: 3,
      completion_tokens: 4,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: rid,
      lm_studio_session_id: rid,
    });
    const q = new URLSearchParams({ kind: "lm", id: rid });
    const res = await app.inject({ method: "GET", url: `/api/chat/session?${q}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { completions: { path: string }[] };
    expect(body.completions.length).toBeGreaterThanOrEqual(1);
    expect(body.completions[0]?.path).toBe("/v1/responses");
  });

  it("returns all completions for proxy kind by conversation_id", async () => {
    const cid = `proxy-detail-${Date.now()}-abcdefgh`;
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    insertCompletion(getDb(), {
      model: "x",
      prompt_tokens: 1,
      completion_tokens: 1,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: cid,
      lm_studio_session_id: "resp_a_detail_abcdefgh",
    });
    insertCompletion(getDb(), {
      model: "y",
      prompt_tokens: 2,
      completion_tokens: 2,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "/v1/responses",
      conversation_id: cid,
      lm_studio_session_id: "resp_b_detail_abcdefgh",
    });
    const q = new URLSearchParams({ kind: "proxy", id: cid });
    const res = await app.inject({ method: "GET", url: `/api/chat/session?${q}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { completions: unknown[] };
    expect(body.completions.length).toBe(2);
  });
});
