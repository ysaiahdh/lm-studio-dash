import { afterEach, describe, expect, it, vi } from "vitest";

describe("SQLite busy_timeout pragma", () => {
  afterEach(async () => {
  const { closeDb } = await import("../src/db/index.js");
  closeDb();
  vi.resetModules();
});

  it("sets busy_timeout when SQLITE_BUSY_TIMEOUT_MS > 0", async () => {
    process.env.SQLITE_BUSY_TIMEOUT_MS = "7000";
    vi.resetModules();
    const { getDb } = await import("../src/db/index.js");
    const db = getDb();
    expect(db.pragma("busy_timeout", { simple: true })).toBe(7000);
  });

  it("does not set busy_timeout when SQLITE_BUSY_TIMEOUT_MS is 0", async () => {
    process.env.SQLITE_BUSY_TIMEOUT_MS = "0";
    vi.resetModules();
    const { getDb } = await import("../src/db/index.js");
    const db = getDb();
    expect(db.pragma("busy_timeout", { simple: true })).toBe(0);
  });
});
