import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const dir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: [path.join(dir, "test/setup-env.ts")],
    fileParallelism: false,
    globals: false,
    /** Full-repo 100% is not enforced; these pure ingest helpers must stay fully covered (see `npm run test:coverage`). */
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary"],
      include: [
        "src/promptCacheLogCorrelation.ts",
        "src/lmsDiagnosticsSyntheticIds.ts",
        "src/lmsDiagnosticsCacheBackfill.ts",
      ],
      thresholds: {
        lines: 100,
        statements: 100,
        functions: 100,
        branches: 100,
      },
    },
  },
});
