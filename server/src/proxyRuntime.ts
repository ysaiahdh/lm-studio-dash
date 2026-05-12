import type http from "node:http";
import { startLmProxy } from "./proxy.js";
import { effectiveProxyEnabled, effectiveProxyPort } from "./runtimeSettings.js";

let instance: http.Server | null = null;

function ensureProxyRunning(): void {
  if (!effectiveProxyEnabled()) return;
  if (instance) return;
  instance = startLmProxy(effectiveProxyPort());
}

export function startProxyIfEnabled(): void {
  ensureProxyRunning();
}

export async function restartProxyFromPrefs(): Promise<void> {
  await closeLmProxy();
  ensureProxyRunning();
}

export function closeLmProxy(): Promise<void> {
  return new Promise((resolve) => {
    if (!instance) {
      resolve();
      return;
    }
    const s = instance;
    instance = null;
    s.close(() => resolve());
  });
}
