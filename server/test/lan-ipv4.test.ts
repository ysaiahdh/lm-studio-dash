import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpUrlsForIpv4Port, listLanIpv4Addresses } from "../src/lanIpv4.js";

describe("lanIpv4", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("collects non-internal IPv4 and builds http URLs", () => {
    vi.spyOn(os, "networkInterfaces").mockReturnValue({
      en0: [
        {
          address: "10.0.0.2",
          netmask: "255.0.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "10.0.0.2/8",
        },
        {
          address: "192.168.88.50",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "192.168.88.50/24",
        },
        {
          address: "127.0.0.1",
          netmask: "255.0.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: true,
          cidr: "127.0.0.1/8",
        },
      ],
    });

    const ips = listLanIpv4Addresses();
    expect(ips).toEqual(["192.168.88.50", "10.0.0.2"]);
    expect(httpUrlsForIpv4Port(ips, 19999)).toEqual([
      "http://192.168.88.50:19999",
      "http://10.0.0.2:19999",
    ]);
  });
});
