import { describe, expect, it } from "vitest";
import { parseAppleSmartBatteryIoreg } from "../src/darwinBatteryPower.js";

const xmlSnippet = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<array>
  <dict>
    <key>AppleRawBatteryVoltage</key>
    <integer>12457</integer>
    <key>InstantAmperage</key>
    <integer>-835</integer>
    <key>IsCharging</key>
    <false/>
  </dict>
</array>
</plist>`;

describe("parseAppleSmartBatteryIoreg", () => {
  it("parses XML plist discharge current into batt_power_out_w", () => {
    const r = parseAppleSmartBatteryIoreg(xmlSnippet);
    expect(r.batt_power_in_w).toBeNull();
    expect(r.batt_power_out_w).toBeCloseTo((12457 * 835) / 1e6, 4);
  });

  it("parses charge current into batt_power_in_w", () => {
    const xml = xmlSnippet.replace("<integer>-835</integer>", "<integer>420</integer>");
    const r = parseAppleSmartBatteryIoreg(xml);
    expect(r.batt_power_out_w).toBeNull();
    expect(r.batt_power_in_w).toBeCloseTo((12457 * 420) / 1e6, 4);
  });

  it("treats tiny currents as unknown", () => {
    const xml = xmlSnippet.replace("<integer>-835</integer>", "<integer>0</integer>");
    const r = parseAppleSmartBatteryIoreg(xml);
    expect(r.batt_power_in_w).toBeNull();
    expect(r.batt_power_out_w).toBeNull();
  });
});
