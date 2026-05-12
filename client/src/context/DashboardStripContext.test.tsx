import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardStripProvider, useDashboardStrip } from "./DashboardStripContext";
import { UiPrefsProvider } from "./UiPrefsContext";

vi.mock("../lib/api", () => ({
  apiFetch: vi.fn(async (path: string) => {
    if (path === "/api/overview/dashboard") {
      return {
        latest: {
          ts: Date.now(),
          cpu_percent: 11.5,
          gpu_util: 22,
          mem_used_bytes: 8 * 1024 ** 3,
          mem_total_bytes: 16 * 1024 ** 3,
          loaded_model_count: 1,
          primary_loaded_model: "test-model",
          active_models_json: '["test-model"]',
          lm_api_ok: 1,
        },
        completions1h: { n: 3, pt: 10, ct: 20, avg_tps: 12.25 },
        completions24h: { n: 10, pt: 40, ct: 80, avg_tps: 8 },
      };
    }
    return {};
  }),
}));

function Probe() {
  const { data } = useDashboardStrip();
  return <span data-testid="tps">{data?.completions1h?.avg_tps ?? "none"}</span>;
}

describe("DashboardStripProvider", () => {
  it("loads overview dashboard on mount", async () => {
    render(
      <UiPrefsProvider>
        <DashboardStripProvider>
          <Probe />
        </DashboardStripProvider>
      </UiPrefsProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("tps")).toHaveTextContent("12.25");
    });
  });
});
