import { useEffect } from "react";

/** When enabled: run tick immediately (if tab visible), then on interval; refresh when tab becomes visible. AbortSignal aborted on cleanup. */
export function useVisibilityIntervalPoll(
  enabled: boolean,
  tick: (signal: AbortSignal) => void | Promise<void>,
  intervalMs: number,
): void {
  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    const poll = () => {
      if (document.hidden) return;
      void tick(ac.signal);
    };
    void poll();
    const id = setInterval(poll, intervalMs);
    const onVis = () => {
      if (!document.hidden) void tick(ac.signal);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      ac.abort();
    };
  }, [enabled, tick, intervalMs]);
}
