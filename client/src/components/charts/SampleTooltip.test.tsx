import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SampleTooltip } from "./SampleTooltip";

describe("SampleTooltip", () => {
  it("renders em dash for null numeric payload", () => {
    render(
      <SampleTooltip
        active
        label="t0"
        payload={[
          { dataKey: "pSys", name: "System W", value: NaN as unknown as number },
        ]}
      />
    );
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("formats finite numbers", () => {
    render(
      <SampleTooltip
        active
        label="t1"
        payload={[{ dataKey: "x", name: "X", value: 1.234 }]}
      />
    );
    expect(screen.getByText("1.23")).toBeInTheDocument();
  });
});
