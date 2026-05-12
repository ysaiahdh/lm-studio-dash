import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

const root = path.join(tmpdir(), "lm-studio-dash-vitest");
fs.mkdirSync(root, { recursive: true });
const dbFile = path.join(root, "vitest.db");

process.env.DB_PATH = dbFile;
process.env.API_KEY = "vitest-api-key";
process.env.REQUIRE_API_KEY_FOR_READS = "false";
process.env.LM_BASE_URL = "http://127.0.0.1:9";
process.env.HOST = "127.0.0.1";
process.env.PROXY_ENABLED = "false";
process.env.PROXY_PORT = "19998";
process.env.PORT = "19999";

function rmIfExists(p: string) {
  try {
    fs.unlinkSync(p);
  } catch {
    /* absent */
  }
}

for (const ext of ["", "-wal", "-shm"]) {
  rmIfExists(dbFile + ext);
}
const prefs = path.join(path.dirname(dbFile), "server-prefs.json");
rmIfExists(prefs);
