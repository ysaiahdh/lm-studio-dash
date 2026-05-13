import fs from "node:fs";
import type { FastifyServerOptions } from "fastify";
import { appendDashboardLogChunk } from "./dashboardLogBuffer.js";

/**
 * Pino NDJSON → stdout (human tail) + in-memory UI buffer + optional append-only file.
 * File lines stay compact (single JSON per line, no pretty-print) per common prod practice.
 */
export function createDashboardLogDestination(logFile?: string): {
  stream: { write(msg: string): void };
  closeFile(): Promise<void>;
} {
  const fileStream =
    logFile != null && logFile.length > 0
      ? fs.createWriteStream(logFile, { flags: "a" })
      : null;

  return {
    stream: {
      write(msg: string) {
        process.stdout.write(msg);
        appendDashboardLogChunk(msg);
        if (!fileStream) return;
        fileStream.write(msg, (err: Error | null | undefined) => {
          if (err) {
            process.stderr.write(
              `[lm-dash] log file write failed: ${err.message}\n`,
            );
          }
        });
      },
    },
    closeFile(): Promise<void> {
      if (!fileStream) return Promise.resolve();
      return new Promise((resolve, reject) => {
        fileStream.end((err?: Error) => (err ? reject(err) : resolve()));
      });
    },
  };
}

export function fastifyLoggerOptions(
  stream: { write(msg: string): void },
  level: string,
): NonNullable<FastifyServerOptions["logger"]> {
  return {
    level,
    stream,
    base: { svc: "lm-dash" },
    redact: {
      paths: [
        "req.headers.authorization",
        'req.headers["x-api-key"]',
        "req.headers.cookie",
      ],
      remove: true,
    },
  };
}
