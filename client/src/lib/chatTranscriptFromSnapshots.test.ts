import { describe, expect, it } from "vitest";
import { transcriptFromTurnSnapshots } from "./chatTranscriptFromSnapshots.js";

describe("transcriptFromTurnSnapshots", () => {
  it("returns empty for no turns", () => {
    expect(transcriptFromTurnSnapshots([])).toEqual([]);
  });

  it("merges cumulative messages across turns", () => {
    const turns = [
      {
        messages_json: JSON.stringify([{ role: "user", content: "Hi" }]),
        assistant_text: "Hello.",
      },
      {
        messages_json: JSON.stringify([
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello." },
          { role: "user", content: "Bye" },
        ]),
        assistant_text: "Goodbye.",
      },
    ];
    expect(transcriptFromTurnSnapshots(turns)).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello." },
      { role: "user", content: "Bye" },
      { role: "assistant", content: "Goodbye." },
    ]);
  });

  it("keeps a longer earlier prefix when a later row is truncated shorter", () => {
    const turns = [
      {
        messages_json: JSON.stringify([
          { role: "user", content: "A" },
          { role: "assistant", content: "B" },
          { role: "user", content: "C" },
        ]),
        assistant_text: "D",
      },
      {
        messages_json: JSON.stringify([{ role: "user", content: "lost" }]),
        assistant_text: "E",
      },
    ];
    expect(transcriptFromTurnSnapshots(turns)).toEqual([
      { role: "user", content: "A" },
      { role: "assistant", content: "B" },
      { role: "user", content: "C" },
      { role: "assistant", content: "D" },
      { role: "assistant", content: "E" },
    ]);
  });
});
