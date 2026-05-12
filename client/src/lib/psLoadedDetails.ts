import { normModelKey } from "./resolveLmsModelKey";

type PsObjectRow = { keys: string[]; contextLength: number | null };

function readCtxFlat(o: Record<string, unknown>): number | null {
  const keys = [
    "contextLength",
    "context_length",
    "maxContextLength",
    "max_context_length",
    "n_ctx",
    "modelContextLength",
    "model_context_length",
    "ctx",
  ];
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.round(v);
    if (typeof v === "string" && v.trim()) {
      const n = Number(String(v).replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) return Math.round(n);
    }
  }
  return null;
}

function readContextDeep(o: Record<string, unknown>): number | null {
  const direct = readCtxFlat(o);
  if (direct != null) return direct;
  for (const nest of ["loadOptions", "load_config", "config", "params", "runtime", "modelInfo", "model_info"]) {
    const n = o[nest];
    if (n && typeof n === "object") {
      const inner = readCtxFlat(n as Record<string, unknown>);
      if (inner != null) return inner;
    }
  }
  return null;
}

function identifierStrings(o: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of ["modelKey", "path", "id", "name", "model", "indexedModelIdentifier"]) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) out.push(v.trim());
  }
  return out;
}

function collectPsObjectRows(node: unknown, depth = 0, acc: PsObjectRow[] = []): PsObjectRow[] {
  if (depth > 14 || node == null) return acc;
  if (Array.isArray(node)) {
    for (const x of node) collectPsObjectRows(x, depth + 1, acc);
    return acc;
  }
  if (typeof node === "object") {
    const o = node as Record<string, unknown>;
    const keys = identifierStrings(o);
    if (keys.length) {
      acc.push({ keys, contextLength: readContextDeep(o) });
    }
    for (const v of Object.values(o)) {
      if (v !== node) collectPsObjectRows(v, depth + 1, acc);
    }
  }
  return acc;
}

/**
 * Best-effort context length for a loaded model key from `lms ps --json` (shape varies by LM Studio version).
 */
export function getLoadedModelContextFromPs(ps: unknown, loadedKey: string): number | null {
  const want = normModelKey(loadedKey);
  if (!want) return null;
  const rows = collectPsObjectRows(ps);
  const wantNorm = want;

  for (const r of rows) {
    for (const id of r.keys) {
      if (normModelKey(id) === wantNorm) return r.contextLength;
    }
  }
  for (const r of rows) {
    for (const id of r.keys) {
      const n = normModelKey(id);
      if (!n) continue;
      if (wantNorm === n || wantNorm.endsWith(`/${n}`) || n.endsWith(`/${wantNorm}`)) {
        return r.contextLength;
      }
    }
  }
  for (const r of rows) {
    for (const id of r.keys) {
      const n = normModelKey(id);
      if (!n) continue;
      if (wantNorm.includes(n) || n.includes(wantNorm)) return r.contextLength;
    }
  }
  return null;
}
