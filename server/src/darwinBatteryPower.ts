import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type DarwinBatteryFlowW = {
  batt_power_in_w: number | null;
  batt_power_out_w: number | null;
};

/** Unsigned i64 in XML text → signed mA; returns null if not representable. */
function toSignedInt64String(decStr: string): number | null {
  try {
    const u = BigInt(decStr.trim());
    const s = u >= 2n ** 63n ? u - 2n ** 64n : u;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function flowFromVoltageAndCurrentMa(voltage_mV: number, i_mA: number): DarwinBatteryFlowW {
  if (!Number.isFinite(voltage_mV) || voltage_mV < 5000 || voltage_mV > 20_000) {
    return { batt_power_in_w: null, batt_power_out_w: null };
  }
  if (!Number.isFinite(i_mA)) return { batt_power_in_w: null, batt_power_out_w: null };
  if (Math.abs(i_mA) <= 3) return { batt_power_in_w: null, batt_power_out_w: null };
  if (Math.abs(i_mA) > 25_000) return { batt_power_in_w: null, batt_power_out_w: null };

  const pW = (voltage_mV * i_mA) / 1e6;
  if (!Number.isFinite(pW)) return { batt_power_in_w: null, batt_power_out_w: null };

  if (i_mA > 0) {
    return { batt_power_in_w: Math.abs(pW), batt_power_out_w: null };
  }
  return { batt_power_in_w: null, batt_power_out_w: Math.abs(pW) };
}

function parseIntegerTag(key: string, raw: string): string | null {
  const re = new RegExp(`<key>${key}<\\/key>\\s*<integer>(-?\\d+)<\\/integer>`, "m");
  const m = raw.match(re);
  return m?.[1] ?? null;
}

/**
 * Parse AppleSmartBattery `ioreg` output (XML plist with `-a`, or legacy text).
 * Uses pack voltage (mV) and instantaneous current (mA): P_W = V_mV * I_mA / 1e6.
 */
export function parseAppleSmartBatteryIoreg(raw: string): DarwinBatteryFlowW {
  const trimmed = raw.trim();

  if (trimmed.startsWith("<?xml") || trimmed.includes("<plist")) {
    const vStr =
      parseIntegerTag("AppleRawBatteryVoltage", raw) ??
      parseIntegerTag("Voltage", raw);
    const iStr =
      parseIntegerTag("InstantAmperage", raw) ?? parseIntegerTag("Amperage", raw);
    if (!vStr || !iStr) return { batt_power_in_w: null, batt_power_out_w: null };
    const voltage_mV = Number(vStr);
    let i_mA = Number(iStr);
    if (!Number.isFinite(i_mA)) return { batt_power_in_w: null, batt_power_out_w: null };
    if (Math.abs(i_mA) > 50_000) {
      const s = toSignedInt64String(iStr);
      if (s == null) return { batt_power_in_w: null, batt_power_out_w: null };
      i_mA = s;
    }
    return flowFromVoltageAndCurrentMa(voltage_mV, i_mA);
  }

  const vMatch = raw.match(/"Voltage"\s*=\s*(\d+)/);
  if (!vMatch) return { batt_power_in_w: null, batt_power_out_w: null };
  const voltage_mV = Number(vMatch[1]);

  const iMatch = raw.match(/"InstantAmperage"\s*=\s*(-?\d+)/);
  if (!iMatch) return { batt_power_in_w: null, batt_power_out_w: null };

  let i_mA = Number(iMatch[1]);
  if (!Number.isFinite(i_mA)) return { batt_power_in_w: null, batt_power_out_w: null };
  if (Math.abs(i_mA) > 50_000) {
    const s = toSignedInt64String(iMatch[1]);
    if (s == null) return { batt_power_in_w: null, batt_power_out_w: null };
    i_mA = s;
  }

  return flowFromVoltageAndCurrentMa(voltage_mV, i_mA);
}

export async function sampleDarwinBatteryFlowFromIoreg(): Promise<DarwinBatteryFlowW> {
  if (process.platform !== "darwin") {
    return { batt_power_in_w: null, batt_power_out_w: null };
  }
  try {
    const { stdout } = await execFileAsync(
      "/usr/sbin/ioreg",
      ["-n", "AppleSmartBattery", "-r", "-a"],
      { encoding: "utf8", timeout: 1200, maxBuffer: 2_000_000 }
    );
    return parseAppleSmartBatteryIoreg(stdout);
  } catch {
    return { batt_power_in_w: null, batt_power_out_w: null };
  }
}
