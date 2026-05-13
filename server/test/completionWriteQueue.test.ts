import { describe, expect, it } from "vitest";

async function flushTicks(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

describe("completionWriteQueue", () => {
  it("runs queued jobs one per tick in FIFO order", async () => {
    const { enqueueCompletionWrite } = await import("../src/completionWriteQueue.js");
    const order: number[] = [];
    enqueueCompletionWrite(() => {
      order.push(1);
    });
    enqueueCompletionWrite(() => {
      order.push(2);
    });
    await flushTicks(8);
    expect(order).toEqual([1, 2]);
  });
});
