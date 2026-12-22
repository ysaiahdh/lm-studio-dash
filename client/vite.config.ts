import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, path.join(__dirname, ".."), "");
  const apiPort = rootEnv.PORT || "8787";
  return {
    resolve: {
      alias: {
        "@": path.join(__dirname, "src"),
      },
    },
    plugins: [react()],
    test: {
      environment: "jsdom",
      setupFiles: ["src/setupTests.ts"],
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/recharts")) return "recharts";
          },
        },
      },
    },
    server: {
      /** Expose the dev server on all interfaces (LAN + Tailscale). */
      host: true,
      /** Allow access via LAN/Tailscale IPs and MagicDNS hostnames. */
      allowedHosts: true,
      port: 5173,
      proxy: {
        "/api": {
          /** Relative /api calls are proxied server-side to the local backend. */
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
          ws: true,
          /** Avoid dev-proxy idle timeouts cutting off long SSE streams (e.g. chat). */
          timeout: 0,
          proxyTimeout: 0,
          configure(proxy) {
            proxy.on("proxyReq", (proxyReq) => {
              const key = rootEnv.API_KEY?.trim();
              if (!key) return;
              if (proxyReq.getHeader("x-api-key")) return;
              proxyReq.setHeader("X-API-Key", key);
            });
          },
        },
      },
    },
  };
});
