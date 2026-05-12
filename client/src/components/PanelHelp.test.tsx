import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PanelHelp } from "./PanelHelp";

const sample = {
  purpose: "Test purpose line.",
  dataSource: "GET /example",
  underTheHood: ["Step one", "Step two"],
  caveats: "Be careful.",
};

describe("PanelHelp", () => {
  afterEach(() => {
    cleanup();
  });

  it("opens on click and shows purpose in portal", async () => {
    render(<PanelHelp content={sample} label="Help test panel" />);
    const btn = screen.getByRole("button", { name: "Help test panel" });
    fireEvent.click(btn);
    await waitFor(() => {
      const el = document.body.querySelector(".panel-help-purpose");
      expect(el?.textContent).toContain("Test purpose line.");
    });
    expect(document.body.textContent).toContain("GET /example");
  });

  it("closes on Escape", async () => {
    render(<PanelHelp content={sample} label="Help escape panel" />);
    const btn = screen.getByRole("button", { name: "Help escape panel" });
    fireEvent.click(btn);
    await waitFor(() => {
      expect(document.body.querySelector(".panel-help-purpose")).toBeTruthy();
    });
    fireEvent.keyDown(document, { key: "Escape", bubbles: true });
    await waitFor(() => {
      expect(document.body.querySelector(".panel-help-purpose")).toBeFalsy();
    });
  });
});
