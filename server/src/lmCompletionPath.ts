/** LM Studio / OpenAI-style completion routes (path or path+query prefix). */
export function isLmCompletionPath(p: string): boolean {
  return p.includes("chat/completions") || p.includes("/completions");
}
