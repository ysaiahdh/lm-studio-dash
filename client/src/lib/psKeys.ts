/** Best-effort parse of `lms ps --json` into loaded model identifiers (mirrors server `extractLoadedModelsFromPs`). */
export function extractLoadedModelKeys(ps: unknown): string[] {
  const keys: string[] = [];
  const add = (s: unknown) => {
    if (typeof s === "string" && s.trim()) keys.push(s.trim());
  };
  const walk = (node: unknown, depth = 0): void => {
    if (depth > 12 || node == null) return;
    if (typeof node === "string") {
      add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const x of node) walk(x, depth + 1);
      return;
    }
    if (typeof node === "object") {
      const o = node as Record<string, unknown>;
      add(o.modelKey);
      add(o.path);
      add(o.id);
      add(o.name);
      add(o.model);
      if (o.models) walk(o.models, depth + 1);
      if (o.data) walk(o.data, depth + 1);
      if (o.instances) walk(o.instances, depth + 1);
      if (o.loaded) walk(o.loaded, depth + 1);
      if (o.items) walk(o.items, depth + 1);
    }
  };
  walk(ps);
  return [...new Set(keys)].slice(0, 64);
}
