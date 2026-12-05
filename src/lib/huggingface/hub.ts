import { randomUUID } from "node:crypto";
import { parquetReadObjects } from "hyparquet";
import { storage, storageKeyFor } from "@/lib/storage";
import { ApiError } from "@/lib/api/respond";
import { rng, shuffle } from "@/lib/review-selection/math";

/** Public datasets from the Hugging Face Hub, read from the dataset
 * viewer's Parquet conversion (datasets-server.huggingface.co). No token:
 * gated and private datasets aren't supported. */

const SERVER = "https://datasets-server.huggingface.co";
const MAX_BYTES = 300 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 50_000;

export interface HubFeature {
  name: string;
  type: string;
  /** ClassLabel names, index-aligned. */
  classNames?: string[];
}

export interface HubSplitInfo {
  config: string;
  split: string;
  rows: number;
  features: HubFeature[];
}

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
  } catch {
    throw new ApiError(502, "Couldn't reach the Hugging Face dataset viewer.");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || body.error) throw new ApiError(res.status === 404 ? 404 : 422, body.error ?? `Hugging Face returned HTTP ${res.status}.`);
  return body;
}

export function assertDatasetId(id: string): string {
  const trimmed = id.trim().replace(/^https?:\/\/huggingface\.co\/datasets\//, "").replace(/\/+$/, "");
  if (!/^[\w.-]+(\/[\w.-]+)?$/.test(trimmed)) throw new ApiError(422, "Enter a dataset id like fancyzhx/ag_news.");
  return trimmed;
}

type InfoResponse = {
  dataset_info: Record<string, { features: Record<string, { _type?: string; dtype?: string; names?: string[] }>; splits?: Record<string, { num_examples: number }> }>;
};

/** Every config × split with its features and row count. */
export async function inspectDataset(dataset: string): Promise<HubSplitInfo[]> {
  const id = assertDatasetId(dataset);
  const info = await getJson<InfoResponse>(`${SERVER}/info?dataset=${encodeURIComponent(id)}`);
  const out: HubSplitInfo[] = [];
  for (const [config, v] of Object.entries(info.dataset_info)) {
    const features: HubFeature[] = Object.entries(v.features).map(([name, f]) => ({
      name,
      type: f._type === "ClassLabel" ? "ClassLabel" : (f.dtype ?? f._type ?? "unknown"),
      classNames: f._type === "ClassLabel" ? f.names : undefined,
    }));
    for (const [split, s] of Object.entries(v.splits ?? {})) out.push({ config, split, rows: s.num_examples, features });
  }
  return out;
}

async function parquetUrls(dataset: string, config: string, split: string): Promise<{ url: string; size: number }[]> {
  const res = await getJson<{ parquet_files: { config: string; split: string; url: string; size: number }[] }>(
    `${SERVER}/parquet?dataset=${encodeURIComponent(dataset)}`,
  );
  const files = res.parquet_files.filter((f) => f.config === config && f.split === split);
  if (!files.length) throw new ApiError(422, `No Parquet files for ${dataset} (${config}/${split}).`);
  const total = files.reduce((a, f) => a + f.size, 0);
  if (total > MAX_BYTES) {
    throw new ApiError(422, `That split is ${(total / 1e6).toFixed(0)} MB of Parquet; the limit is ${MAX_BYTES / 1e6} MB. Pick a smaller split.`);
  }
  return files;
}

export interface HubImportOptions {
  dataset: string;
  config: string;
  split: string;
  /** Columns to keep, in order. The label column is appended after them. */
  textColumns: string[];
  labelColumn?: string | null;
  /** Name for the label column in the imported dataset. */
  labelAs?: string;
  labelMap?: Record<string, string>;
  /** Keep only these (mapped) label values, e.g. a Banking77 subset. */
  labelSubset?: string[];
  /** Rows to keep after filtering; sampled with `seed`, stratified by label. */
  limit: number;
  seed: number;
}

/** Downloads a split, maps labels, samples, and stages it as a JSONL file.
 * Returns the storage key; the caller previews and confirms it exactly like
 * an uploaded file. Each row gets `hf_index`, its position in the split, so
 * a sample can be traced back to the source. */
export async function stageHubImport(workspaceId: string, o: HubImportOptions): Promise<{ storageKey: string; filename: string; sourceRows: number; kept: number; labelCounts: Record<string, number> }> {
  const dataset = assertDatasetId(o.dataset);
  const splits = await inspectDataset(dataset);
  const split = splits.find((s) => s.config === o.config && s.split === o.split);
  if (!split) throw new ApiError(422, `${dataset} has no ${o.config}/${o.split} split.`);
  const known = new Set(split.features.map((f) => f.name));
  const wanted = [...o.textColumns, ...(o.labelColumn ? [o.labelColumn] : [])];
  const missing = wanted.filter((c) => !known.has(c));
  if (missing.length) throw new ApiError(422, `Unknown column(s) in ${o.split}: ${missing.join(", ")}.`);
  const classNames = o.labelColumn ? split.features.find((f) => f.name === o.labelColumn)?.classNames : undefined;

  const rows: Record<string, unknown>[] = [];
  for (const file of await parquetUrls(dataset, o.config, o.split)) {
    let buf: ArrayBuffer;
    try {
      const res = await fetch(file.url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(String(res.status));
      buf = await res.arrayBuffer();
    } catch {
      throw new ApiError(502, "Couldn't download the dataset's Parquet file from Hugging Face.");
    }
    rows.push(...((await parquetReadObjects({ file: buf, columns: wanted })) as Record<string, unknown>[]));
  }

  const labelAs = o.labelAs || o.labelColumn || "label";
  const subset = o.labelSubset?.length ? new Set(o.labelSubset) : null;
  const mapped: Record<string, unknown>[] = [];
  rows.forEach((r, index) => {
    const out: Record<string, unknown> = { hf_index: index };
    for (const c of o.textColumns) out[c] = typeof r[c] === "bigint" ? Number(r[c]) : r[c];
    if (o.labelColumn) {
      let v = r[o.labelColumn];
      if (typeof v === "bigint") v = Number(v);
      if (classNames && typeof v === "number") v = v >= 0 ? classNames[v] : null;
      const s = v === null || v === undefined ? null : String(v);
      const label = s !== null ? (o.labelMap?.[s] ?? s) : null;
      if (label === null) return; // unlabeled rows (e.g. hidden test labels) can't be evaluated
      if (subset && !subset.has(label)) return;
      out[labelAs] = label;
    }
    mapped.push(out);
  });

  const limit = Math.min(o.limit, MAX_IMPORT_ROWS, mapped.length);
  const sample = o.labelColumn ? stratifiedSample(mapped, (r) => String(r[labelAs]), limit, o.seed) : shuffle(mapped, rng(o.seed)).slice(0, limit);
  sample.sort((a, b) => (a.hf_index as number) - (b.hf_index as number));

  const labelCounts: Record<string, number> = {};
  if (o.labelColumn) for (const r of sample) labelCounts[String(r[labelAs])] = (labelCounts[String(r[labelAs])] ?? 0) + 1;

  const base = `${dataset.split("/").pop()}-${o.split}${o.labelSubset?.length ? `-k${new Set(o.labelSubset).size}` : ""}${limit < mapped.length ? `-${limit}` : ""}`;
  const filename = `${base}.jsonl`;
  const storageKey = storageKeyFor("datasets", workspaceId, `${randomUUID()}.jsonl`);
  await storage.put(storageKey, Buffer.from(sample.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8"));
  return { storageKey, filename, sourceRows: rows.length, kept: sample.length, labelCounts };
}

/** Proportional stratified sample (largest remainder), seeded. Keeps class
 * proportions of the source exactly, which a plain random sample of a few
 * hundred rows from a 77-class set would not. */
export function stratifiedSample<T>(rows: T[], key: (r: T) => string, n: number, seed: number): T[] {
  if (n >= rows.length) return rows.slice();
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const random = rng(seed);
  const entries = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const quotas = entries.map(([k, g]) => ({ k, g, exact: (g.length / rows.length) * n }));
  let taken = 0;
  const counts = quotas.map((q) => {
    const c = Math.floor(q.exact);
    taken += c;
    return c;
  });
  quotas
    .map((q, i) => ({ i, r: q.exact - Math.floor(q.exact) }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .slice(0, n - taken)
    .forEach(({ i }) => (counts[i] += 1));
  return quotas.flatMap((q, i) => shuffle(q.g, random).slice(0, counts[i]));
}
