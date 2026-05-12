import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RuntimeProvider, useRuntimeStatus } from "./RuntimeContext";

vi.mock("../lib/api", () => ({
  apiFetch: vi.fn(async (path: string) => {
    if (path === "/api/health") {
      return {
        ok: true,
        time: 1,
        lmBaseUrl: "http://lm.test",
        listenHost: "127.0.0.1",
        listenPort: 4000,
        lastSampleTs: Date.now() - 3000,
        lmApiOk: true,
      };
    }
    if (path === "/api/config") {
      return {
        proxyEnabled: true,
        proxyPort: 8080,
        sampleIntervalMs: 8000,
        mutationsRequireApiKey: false,
        requireApiKeyForReads: false,
      };
    }
    return {};
  }),
}));

function BindProbe() {
  const s = useRuntimeStatus();
  return (
    <span data-testid="bind">{s.bindLabel}</span>
  );
}

describe("RuntimeProvider", () => {
  it("exposes derived bind label from health/config", async () => {
    render(
      <RuntimeProvider>
        <BindProbe />
      </RuntimeProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("bind")).toHaveTextContent("127.0.0.1:4000");
    });
  });
});
