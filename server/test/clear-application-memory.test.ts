import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { deleteApplicationDataFromDb } from "../src/clearApplicationMemory.js";
import { migrate } from "../src/db/migrate.js";

describe("deleteApplicationDataFromDb", () => {
  it("removes all rows from application tables", () => {
    const db = new Database(":memory:");
    migrate(db);
    db.prepare(`INSERT INTO events (ts, type, payload) VALUES (?, ?, ?)`).run(
      1,
      "noise",
      "{}",
    );
    db.prepare(`INSERT INTO metric_samples (ts, lm_api_ok) VALUES (?, 1)`).run(2);
    deleteApplicationDataFromDb(db);
    expect(
      (db.prepare(`SELECT COUNT(*) as c FROM events`).get() as { c: number }).c,
    ).toBe(0);
    expect(
      (db.prepare(`SELECT COUNT(*) as c FROM metric_samples`).get() as { c: number }).c,
    ).toBe(0);
    db.close();
  });
});
