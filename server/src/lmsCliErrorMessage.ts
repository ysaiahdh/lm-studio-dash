import os from "node:os";

export type LmsExitCapture = {
  code: number | null;
  stdout: string;
  stderr: string;
};

/**
 * Human-readable message when `lms` exits non-zero. Adds remediation when LM
 * Studio rejects CLI auth (wrong/stale binary vs running app).
 */
export function formatLmsNonZeroExitMessage(
  args: string[],
  res: LmsExitCapture,
  homeDir: string = os.homedir(),
): string {
  const tail = [res.stderr, res.stdout].filter(Boolean).join("\n").trim();
  const head = `lms exited ${res.code}: ${args.join(" ")}`;
  const body = tail ? `\n${tail}` : "";
  const blob = `${res.stderr}\n${res.stdout}`;
  if (/Invalid passkey|Failed to authenticate/i.test(blob)) {
    const displayHome = homeDir.replace(/\\/g, "/").replace(/\/+$/u, "");
    const pLmstudio = `${displayHome}/.lmstudio/bin/lms`;
    const pCache = `${displayHome}/.cache/lm-studio/bin/lms`;
    const hint = `\n\nLM Studio rejected this CLI (passkey mismatch). Use the \`lms\` binary bundled with your installed LM Studio — set LMS_PATH in the dashboard .env to that file (try ${pLmstudio} or ${pCache}), restart the server, and keep LM Studio running. If LMS_PATH is unset, an older file under ~/.cache can shadow the app; remove conflicting \`lms\` from PATH or point LMS_PATH explicitly.`;
    return `${head}${body}${hint}`;
  }
  return `${head}${body}`;
}
