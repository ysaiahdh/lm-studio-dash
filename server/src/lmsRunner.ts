import { spawn } from "node:child_process";
import { env } from "./env.js";

export type LmsSpawnResult = {
  code: number | null;
  stdout: string;
  stderr: string;
};

const DEFAULT_TIMEOUT_MS = 120_000;
const SHORT_TIMEOUT_MS = 60_000;

function lmsBinary(): string {
  return env.LMS_PATH?.trim() || "lms";
}

export function runLms(
  args: string[],
  options?: { timeoutMs?: number; cwd?: string }
): Promise<LmsSpawnResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const bin = lmsBinary();

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options?.cwd,
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`lms timed out after ${timeoutMs}ms: ${bin} ${args.join(" ")}`));
    }, timeoutMs);

    child.stdout?.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? null, stdout, stderr });
    });
  });
}

export async function lmsJson(args: string[]): Promise<unknown> {
  const res = await runLms(args, { timeoutMs: SHORT_TIMEOUT_MS });
  if (res.code !== 0) {
    throw new Error(
      `lms exited ${res.code}: ${args.join(" ")}\n${res.stderr || res.stdout}`
    );
  }
  const text = res.stdout.trim();
  if (!text) return null;
  return JSON.parse(text) as unknown;
}

export async function lmsLsJson(): Promise<unknown> {
  return lmsJson(["ls", "--json"]);
}

export async function lmsPsJson(): Promise<unknown> {
  return lmsJson(["ps", "--json"]);
}

export async function lmsServerStatus(): Promise<string> {
  const res = await runLms(["server", "status"], { timeoutMs: 15_000 });
  return (res.stdout + res.stderr).trim();
}

export async function lmsServerStart(): Promise<LmsSpawnResult> {
  return runLms(["server", "start"], { timeoutMs: 60_000 });
}

export async function lmsServerStop(): Promise<LmsSpawnResult> {
  return runLms(["server", "stop"], { timeoutMs: 60_000 });
}

export type LoadOptions = {
  gpu?: string;
  contextLength?: number;
  parallel?: number;
  ttl?: number;
  identifier?: string;
  estimateOnly?: boolean;
  yes?: boolean;
};

export function buildLoadArgs(modelKey: string, opts: LoadOptions): string[] {
  const args = ["load"];
  if (opts.estimateOnly) args.push("--estimate-only");
  if (opts.gpu) args.push("--gpu", opts.gpu);
  if (opts.contextLength != null)
    args.push("--context-length", String(opts.contextLength));
  if (opts.parallel != null) args.push("--parallel", String(opts.parallel));
  if (opts.ttl != null) args.push("--ttl", String(opts.ttl));
  if (opts.identifier) args.push("--identifier", opts.identifier);
  if (opts.yes) args.push("--yes");
  args.push(modelKey);
  return args;
}

export async function lmsLoad(
  modelKey: string,
  opts: LoadOptions
): Promise<LmsSpawnResult> {
  return runLms(buildLoadArgs(modelKey, opts), { timeoutMs: 600_000 });
}

export async function lmsUnload(
  modelKey?: string,
  all?: boolean
): Promise<LmsSpawnResult> {
  const args = ["unload"];
  if (all) args.push("--all");
  if (modelKey) args.push(modelKey);
  return runLms(args, { timeoutMs: 120_000 });
}

export type GetStreamHandlers = {
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
};

export function streamLmsGet(
  name: string,
  flags: { yes?: boolean; mlx?: boolean; gguf?: boolean },
  handlers: GetStreamHandlers
): Promise<LmsSpawnResult> {
  const args = ["get"];
  if (flags.yes !== false) args.push("--yes");
  if (flags.mlx) args.push("--mlx");
  if (flags.gguf) args.push("--gguf");
  if (name) args.push(name);

  const bin = lmsBinary();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`lms get timed out: ${args.join(" ")}`));
    }, 3_600_000);

    child.stdout?.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      stdout += s;
      handlers.onStdout?.(s);
    });
    child.stderr?.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      stderr += s;
      handlers.onStderr?.(s);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? null, stdout, stderr });
    });
  });
}
