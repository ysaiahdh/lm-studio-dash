/**
 * Human-friendly base URL for opening the dashboard in a browser on the same machine.
 * When the process binds all interfaces, prefer loopback for the displayed link.
 */
export function formatDashboardLocalUrl(listenHost: string, port: number): string {
  const h =
    listenHost === "0.0.0.0" || listenHost === "::" || listenHost === "[::]"
      ? "127.0.0.1"
      : listenHost;
  if (h.includes(":") && !h.startsWith("[")) {
    return `http://[${h}]:${port}`;
  }
  return `http://${h}:${port}`;
}
