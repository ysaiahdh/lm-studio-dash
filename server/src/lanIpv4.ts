import os from "node:os";

/** Prefer common private LAN ranges for display order (192.168 → 10 → 172.16–31 → other → link-local). */
function lanIpv4SortScore(ip: string): number {
  if (ip.startsWith("192.168.")) return 0;
  if (ip.startsWith("10.")) return 1;
  const p = ip.split(".").map((x) => parseInt(x, 10));
  if (p.length === 4 && p[0] === 172 && p[1] >= 16 && p[1] <= 31) return 2;
  if (ip.startsWith("169.254.")) return 4;
  return 3;
}

/**
 * Non-internal IPv4 addresses on this host (e.g. 192.168.x.x), deduped and sorted for display.
 */
export function listLanIpv4Addresses(): string[] {
  const found: string[] = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    if (!addrs) continue;
    for (const a of addrs) {
      const fam = a.family as string | number;
      if (fam !== "IPv4" && fam !== 4) continue;
      if (a.internal) continue;
      const ip = a.address;
      if (!ip || ip === "127.0.0.1") continue;
      found.push(ip);
    }
  }
  const unique = [...new Set(found)];
  unique.sort((a, b) => lanIpv4SortScore(a) - lanIpv4SortScore(b) || a.localeCompare(b, undefined, { numeric: true }));
  return unique;
}

export function httpUrlsForIpv4Port(ips: readonly string[], port: number): string[] {
  return ips.map((ip) => `http://${ip}:${port}`);
}
