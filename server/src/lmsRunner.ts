import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "./env.js";
import { effectiveLmsPsCacheMs } from "./effectiveTelemetry.js";
import { formatLmsNonZeroExitMessage } from "./lmsCliErrorMessage.js";

export type LmsSpawnResult = {
  code: number | null;
  stdout: string;
  stderr: string;
};

const DEFAULT_TIMEOUT_MS = 120_000;
const SHORT_TIMEOUT_MS = 60_000;

/** Well-known install dirs (prefer app bundle under ~/.lmstudio before ~/.cache). */
const LMS_HOME_REL = [
  [".lmstudio", "bin", "lms"],
  [".cache", "lm-studio", "bin", "lms"],
] as const;

function lmsBinaryNames(): string[] {
  if (process.platform !== "win32") return ["lms"];
  return ["lms.exe", "lms.cmd", "lms.bat", "lms"];
}

function resolveMaybeHome(p: string): string {
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function isExistingFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function lmsCandidateDirs(): string[] {
  const home = os.homedir();
  const dirs: string[] = [];
  for (const parts of LMS_HOME_REL) dirs.push(path.join(home, ...parts.slice(0, -1)));
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA?.trim();
    if (local) {
      dirs.push(path.join(local, "LM-Studio", "bin"));
      dirs.push(path.join(local, "LM-Studio", "resources", "bin"));
      dirs.push(path.join(local, "Programs", "LM Studio", "bin"));
    }
    const appData = process.env.APPDATA?.trim();
    if (appData) dirs.push(path.join(appData, "LM Studio", "bin"));
  }
  const pathEnv = process.env.PATH ?? "";
  for (const entry of pathEnv.split(path.delimiter)) {
    if (entry.trim()) dirs.push(entry.trim());
  }
  return [...new Set(dirs)];
}

function needsWindowsShell(bin: string): boolean {
  return process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
}

function spawnLmsProcess(bin: string, args: string[], extra?: { cwd?: string }) {
  const useShell = needsWindowsShell(bin);
  return spawn(bin, args, {
    cwd: extra?.cwd,
    env: { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: useShell,
  });
}

/** Kill child process tree (Windows `.cmd` shims spawn node as a grandchild). */
function killChildTree(child: ChildProcess): void {
  try {
    if (process.platform === "win32" && child.pid) {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", () => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      });
      return;
    }
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
}

function spawnLmsError(bin: string, err: NodeJS.ErrnoException): Error {
  if (err.code === "ENOENT") {
    const home = os.homedir();
    const hint =
      process.platform === "win32"
        ? `Install LM Studio and the CLI, then set LMS_PATH to a real file (try ${path.join(home, ".lmstudio", "bin", "lms.exe")} or ${path.join(home, ".cache", "lm-studio", "bin", "lms.exe")}) or run "lms bootstrap" so your PowerShell PATH includes lms. GUI launches often have a minimal PATH.`
        : `Install LM Studio and the CLI, then set LMS_PATH to a real file (try ${path.join(home, ".lmstudio", "bin", "lms")} or ${path.join(home, ".cache", "lm-studio", "bin", "lms")}) or run "lms bootstrap" so your shell PATH includes lms. GUI launches often have a minimal PATH.`;
    return new Error(`Cannot run lms (ENOENT): nothing found at "${bin}". ${hint}`);
  }
  return err;
}

/**
 * Resolved path or `lms` for PATH lookup. If `LMS_PATH` is unset, scans common
 * LM Studio install locations under the current user's home directory (and on
 * Windows also `%LOCALAPPDATA%` plus `PATH` entries with `.exe`/`.cmd` names).
 */
export function getResolvedLmsBinary(): string {
  const raw = env.LMS_PATH?.trim();
  if (raw) return resolveMaybeHome(raw);

  const names = lmsBinaryNames();
  for (const dir of lmsCandidateDirs()) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (isExistingFile(p)) return p;
    }
  }
  return process.platform === "win32" ? "lms.exe" : "lms";
}

function lmsBinary(): string {
  return getResolvedLmsBinary();
}

export function runLms(
  args: string[],
  options?: { timeoutMs?: number; cwd?: string }
): Promise<LmsSpawnResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const bin = lmsBinary();

  return new Promise((resolve, reject) => {
    const child = spawnLmsProcess(bin, args, { cwd: options?.cwd });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      killChildTree(child);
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
      reject(spawnLmsError(bin, err as NodeJS.ErrnoException));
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
    throw new Error(formatLmsNonZeroExitMessage(args, res));
  }
  const text = res.stdout.trim();
  if (!text) return null;
  return JSON.parse(text) as unknown;
}

export async function lmsLsJson(): Promise<unknown> {
  return lmsJson(["ls", "--json"]);
}

let lmsPsJsonCache: { value: unknown; ts: number } | null = null;

/**
 * `lms ps --json` with short in-process TTL so `/api/lms/ps` and the sampler do not spawn
 * duplicate processes back-to-back. Sampler passes `{ bypassCache: true }` on scheduled LM polls.
 */
export async function lmsPsJson(opts?: { bypassCache?: boolean }): Promise<unknown> {
  const ttl = effectiveLmsPsCacheMs();
  if (
    !opts?.bypassCache &&
    ttl > 0 &&
    lmsPsJsonCache &&
    Date.now() - lmsPsJsonCache.ts < ttl
  ) {
    return lmsPsJsonCache.value;
  }
  const value = await lmsJson(["ps", "--json"]);
  lmsPsJsonCache = { value, ts: Date.now() };
  return value;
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
    const child = spawnLmsProcess(bin, args);

    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      killChildTree(child);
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
      reject(spawnLmsError(bin, err as NodeJS.ErrnoException));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? null, stdout, stderr });
    });
  });
}

export type LmsLogStreamOpts = {
  source?: string;
  /** When set, `--filter` is passed (comma-separated `input` / `output`). Omit for LM default: both input and output on `--source model`. */
  filter?: string;
  jsonLines?: boolean;
  /** When true, append `--stats` so prediction token/TPS fields are present on model output lines (LM CLI 0.3.26+). */
  stats?: boolean;
};

/** Long-running `lms log stream`; caller must `kill()` the child when the client disconnects. */
export function spawnLmsLogStream(opts: LmsLogStreamOpts): ChildProcess {
  const args = ["log", "stream"];
  if (opts.source?.trim()) args.push("--source", opts.source.trim());
  if (opts.filter?.trim()) args.push("--filter", opts.filter.trim());
  if (opts.stats) args.push("--stats");
  if (opts.jsonLines) args.push("--json");
  const bin = lmsBinary();
  return spawnLmsProcess(bin, args);
}
