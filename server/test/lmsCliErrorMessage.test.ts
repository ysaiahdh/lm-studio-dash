import { describe, expect, it } from "vitest";

import { formatLmsNonZeroExitMessage } from "../src/lmsCliErrorMessage.js";

describe("formatLmsNonZeroExitMessage", () => {
  it("appends passkey hint when LM rejects auth", () => {
    const stderr = `[LMStudioClient] WebSocket error: Error: Failed to authenticate: Invalid passkey for lms CLI client.`;
    const msg = formatLmsNonZeroExitMessage(
      ["ps", "--json"],
      { code: 1, stdout: "", stderr },
      "/Users/x",
    );
    expect(msg).toContain("lms exited 1: ps --json");
    expect(msg).toContain("Invalid passkey");
    expect(msg).toContain("LMS_PATH");
    expect(msg).toContain("/Users/x/.lmstudio/bin/lms");
  });

  it("returns compact message without hint for generic failures", () => {
    const msg = formatLmsNonZeroExitMessage(
      ["ls", "--json"],
      { code: 2, stdout: "", stderr: "some other problem" },
      "/Users/x",
    );
    expect(msg).toBe("lms exited 2: ls --json\nsome other problem");
    expect(msg).not.toContain("LMS_PATH");
  });
});
