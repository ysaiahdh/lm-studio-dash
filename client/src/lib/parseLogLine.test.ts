import { describe, expect, it } from "vitest";
import { LOG_LEVEL_CLASS, parseLogLine } from "./parseLogLine";

describe("parseLogLine", () => {
  it("treats non-JSON lines as plain text", () => {
    expect(parseLogLine("hello world")).toEqual({ kind: "text", text: "hello world" });
    expect(parseLogLine(" not json ")).toEqual({ kind: "text", text: " not json " });
  });

  it("treats invalid JSON starting with { as text", () => {
    const line = "{broken";
    expect(parseLogLine(line)).toEqual({ kind: "text", text: line });
  });

  it("parses Pino-style JSON with numeric level and msg", () => {
    const line = JSON.stringify({
      level: 30,
      time: 1_700_000_000_000,
      msg: "server started",
      pid: 1,
    });
    const r = parseLogLine(line);
    expect(r.kind).toBe("structured");
    if (r.kind !== "structured") return;
    expect(r.levelKey).toBe("info");
    expect(r.levelLabel).toBe("INFO");
    expect(r.message).toBe("server started");
    expect(r.time).toMatch(/^\d{4}-\d{2}-\d{2} /);
    expect(r.detail).toBeNull();
  });

  it("maps string severity / level labels", () => {
    const warn = parseLogLine(JSON.stringify({ severity: "WARN", msg: "x" }));
    expect(warn.kind).toBe("structured");
    if (warn.kind === "structured") expect(warn.levelKey).toBe("warn");

    const info = parseLogLine(JSON.stringify({ level: "INFORMATION", message: "m" }));
    expect(info.kind).toBe("structured");
    if (info.kind === "structured") expect(info.levelKey).toBe("info");
  });

  it("maps numeric Pino level when no string level", () => {
    const err = parseLogLine(JSON.stringify({ level: 50, msg: "boom" }));
    expect(err.kind).toBe("structured");
    if (err.kind === "structured") {
      expect(err.levelKey).toBe("error");
      expect(err.levelLabel).toBe("ERROR");
    }
  });

  it("prefers severity string over numeric level", () => {
    const r = parseLogLine(JSON.stringify({ level: 30, severity: "ERROR", msg: "mixed" }));
    expect(r.kind).toBe("structured");
    if (r.kind === "structured") expect(r.levelKey).toBe("error");
  });

  it("uses (no message) when detail exists but msg missing", () => {
    const r = parseLogLine(JSON.stringify({ level: 30, extra: { a: 1 } }));
    expect(r.kind).toBe("structured");
    if (r.kind === "structured") {
      expect(r.message).toBe("(no message)");
      expect(r.detail).toContain("extra");
    }
  });

  it("truncates long string timestamps in display", () => {
    const long = "a".repeat(40);
    const r = parseLogLine(JSON.stringify({ level: 30, msg: "ok", time: long }));
    expect(r.kind).toBe("structured");
    if (r.kind === "structured") {
      expect(r.time).toContain("…");
      expect(r.time!.length).toBeLessThanOrEqual(26);
    }
  });

  it("truncates long detail JSON", () => {
    const big = "x".repeat(400);
    const r = parseLogLine(JSON.stringify({ level: 30, msg: "m", payload: big }));
    expect(r.kind).toBe("structured");
    if (r.kind === "structured" && r.detail) {
      expect(r.detail.endsWith("…")).toBe(true);
      expect(r.detail.length).toBeLessThanOrEqual(280);
    }
  });

  it("exposes CSS class map for every level key", () => {
    for (const k of ["trace", "debug", "info", "warn", "error", "fatal", "unknown"] as const) {
      expect(typeof LOG_LEVEL_CLASS[k]).toBe("string");
      expect(LOG_LEVEL_CLASS[k].length).toBeGreaterThan(0);
    }
  });
});
