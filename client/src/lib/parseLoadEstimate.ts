/** Strip common ANSI sequences from CLI output. */
function stripAnsi(s: string): string {
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

/**
 * Best-effort parse of `lms load --estimate-only` (or similar) stdout/stderr into load form fields.
 * LM Studio CLI wording varies by version; unfilled fields stay undefined.
 */
export function parseLoadEstimateText(text: string): {
  contextLength?: string;
  parallel?: string;
  gpu?: string;
  ttl?: string;
  identifier?: string;
} {
  const t = stripAnsi(text);
  const out: {
    contextLength?: string;
    parallel?: string;
    gpu?: string;
    ttl?: string;
    identifier?: string;
  } = {};

  const pickInt = (re: RegExp): string | undefined => {
    const m = t.match(re);
    if (!m?.[1]) return undefined;
    const n = m[1].replace(/,/g, "");
    return /^\d+$/.test(n) ? n : undefined;
  };

  /**
   * LM Studio often prints both a brochure "maximum context" (upstream HF)
   * and a smaller compiled `n_ctx` for a quantized GGUF. Prefer the value
   * that reflects the actual load line / engine context, not the largest
   * number in the blob.
   */
  const fromWouldRun = pickInt(
    /\bWould run:[^\n]*--context-length[= ]\s*(\d[\d,]*)/i,
  );
  const fromFlag = pickInt(/--context-length[= ]\s*(\d[\d,]*)/i);
  const fromNctx = pickInt(/\bn_ctx\s*[:=]\s*(\d[\d,]*)\b/i);
  const fromCtxToken = pickInt(/\bctx\s*[:=]\s*(\d[\d,]*)\b/i);
  const fromContextPhrase = pickInt(
    /\bcontext\s+length\s*[:=]\s*(\d[\d,]*)\b/i,
  );
  const fromBrochure =
    pickInt(/\bmaximum\s+context\s+length\s*[:=]\s*(\d[\d,]*)\b/i) ??
    pickInt(/\bmax(?:imum)?\s+context\s*[:=]\s*(\d[\d,]*)\b/i);

  out.contextLength =
    fromWouldRun ??
    fromFlag ??
    fromNctx ??
    fromCtxToken ??
    fromContextPhrase ??
    fromBrochure;

  out.parallel =
    pickInt(/\bparallel[^\d]{0,32}(\d{1,4})\b/i) ?? pickInt(/--parallel[= ](\d+)/i);

  out.ttl = pickInt(/\bttl[^\d]{0,12}(\d+)\b/i) ?? pickInt(/--ttl[= ](\d+)/i);

  const idm = t.match(/\bidentifier[:\s]+([a-zA-Z0-9._/-]{1,120})\b/i);
  if (idm?.[1]) out.identifier = idm[1].trim();

  if (/\b(?:gpu|vram)\s*offload\b[^\n]{0,40}\bmax\b/i.test(t) || /\boffload[:\s]+max\b/i.test(t)) {
    out.gpu = "max";
  } else if (/\bfull\s+gpu\b/i.test(t) || /\b100%\s*offload\b/i.test(t)) {
    out.gpu = "max";
  }

  return out;
}
