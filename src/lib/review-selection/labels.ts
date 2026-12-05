import type { SmartColumnType } from "@/generated/prisma/browser";

/** The answer space of a Smart Column version, in a fixed order. Every
 * model's distribution is aligned to this before selection or scoring. */
export function versionLabels(type: SmartColumnType | string, labels: unknown): string[] {
  if (type === "RATING" && Array.isArray(labels)) return labels.map(String);
  if (type === "BINARY") return ["yes", "no"];
  return Object.keys((labels ?? {}) as Record<string, unknown>);
}

/** A stored probability map as a vector over `labels`. Rating predictions
 * key probabilities by level index ("0", "1", …); choices by option name. */
export function alignProbabilities(type: SmartColumnType | string, labels: string[], probabilities: unknown): number[] | null {
  if (!probabilities || typeof probabilities !== "object") return null;
  const p = probabilities as Record<string, number>;
  const v = labels.map((label, i) => Number((type === "RATING" ? p[String(i)] : p[label]) ?? 0));
  return v.some((x) => x > 0) ? v : null;
}

export function labelIndex(labels: string[], label: string | null | undefined): number {
  if (label === null || label === undefined) return -1;
  const exact = labels.indexOf(label);
  if (exact >= 0) return exact;
  const lower = label.trim().toLowerCase();
  return labels.findIndex((l) => l.toLowerCase() === lower);
}

/** Maps a raw reference-column value onto an option index: the explicit
 * mapping first, then a case-insensitive match, then a numeric level index
 * for Rating columns. -1 = no match (the row is left out of scoring). */
export function resolveReference(
  type: SmartColumnType | string,
  labels: string[],
  raw: unknown,
  mapping: Record<string, string> | null | undefined,
): number {
  if (raw === null || raw === undefined) return -1;
  const text = String(raw).trim();
  if (!text) return -1;
  const mapped = mapping?.[text];
  if (mapped !== undefined) return labelIndex(labels, mapped);
  const direct = labelIndex(labels, text);
  if (direct >= 0) return direct;
  if (type === "BINARY") {
    const t = text.toLowerCase();
    if (["true", "1", "y"].includes(t)) return labels.indexOf("yes");
    if (["false", "0", "n"].includes(t)) return labels.indexOf("no");
  }
  if (type === "RATING" && /^\d+$/.test(text)) {
    const i = Number(text);
    if (i < labels.length) return i;
  }
  return -1;
}
