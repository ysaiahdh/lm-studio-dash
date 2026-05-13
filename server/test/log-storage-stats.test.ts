import { describe, expect, it } from "vitest";
import { appendDashboardLogChunk, getDashboardLogsBufferByteLength } from "../src/dashboardLogBuffer.js";
import { getDashboardLogStorageStats } from "../src/logStorageStats.js";

describe("getDashboardLogStorageStats", () => {
  it("includes in-memory buffer size", () => {
    appendDashboardLogChunk('{"msg":"vitest-log-storage-line"}\n');
    const buf = getDashboardLogsBufferByteLength();
    expect(buf).toBeGreaterThan(0);
    const s = getDashboardLogStorageStats();
    expect(s.bufferBytes).toBe(buf);
    expect(s.totalBytes).toBeGreaterThanOrEqual(s.bufferBytes);
    expect(typeof s.logFileConfigured).toBe("boolean");
  });
});
