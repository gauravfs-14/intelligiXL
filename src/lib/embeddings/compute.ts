import path from "node:path";
import { prisma } from "@/lib/prisma";
import { JobStatus } from "@/generated/prisma/client";
import { buildSourceState } from "@/lib/decision-models/normalize";
import { l2normalize } from "@/lib/review-selection/math";
import { JobLogger } from "@/lib/smart-columns/job-log";
import { logActivity, plural } from "@/lib/activity/log";
import { embeddingKey, ENCODERS, isEncoderId, type EncoderId } from "./encoders";
import { vectorToBytes } from "./store";

const BATCH = 32;

export type Encoder = (texts: string[]) => Promise<Float32Array[]>;

let minilm: Promise<Encoder> | null = null;

/** all-MiniLM-L6-v2 via transformers.js (ONNX, CPU). Imported lazily so the
 * web process never loads the native runtime; only the worker and the CLI
 * compute embeddings. Model files cache under .data/models. */
function loadMiniLm(): Promise<Encoder> {
  if (!minilm) {
    minilm = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      const storage = path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.LOCAL_STORAGE_DIR ?? ".data/storage");
      env.cacheDir = path.join(path.dirname(storage), "models");
      const extract = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "fp32" });
      return async (texts: string[]) => {
        const out = await extract(texts, { pooling: "mean", normalize: true });
        return (out.tolist() as number[][]).map((v) => Float32Array.from(v));
      };
    })();
    minilm.catch(() => (minilm = null));
  }
  return minilm;
}

// --- Hashed TF-IDF --------------------------------------------------------------

const HASH_DIM = 1024;

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function features(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = [...words];
  for (let i = 1; i < words.length; i++) out.push(`${words[i - 1]} ${words[i]}`);
  return out;
}

/** Sublinear TF × smoothed IDF over the whole corpus, signed feature
 * hashing, unit norm. IDF needs every text, so this encodes all at once. */
export function hashedTfidf(texts: string[]): Float32Array[] {
  const docs = texts.map(features);
  const df = new Map<number, number>();
  for (const doc of docs) for (const b of new Set(doc.map((f) => fnv1a(f) % HASH_DIM))) df.set(b, (df.get(b) ?? 0) + 1);
  const n = texts.length;
  return docs.map((doc) => {
    const tf = new Map<string, number>();
    for (const f of doc) tf.set(f, (tf.get(f) ?? 0) + 1);
    const v = new Float32Array(HASH_DIM);
    for (const [f, c] of tf) {
      const h = fnv1a(f);
      const bucket = h % HASH_DIM;
      const sign = (h >>> 31) & 1 ? -1 : 1;
      v[bucket] += sign * (1 + Math.log(c)) * (Math.log((1 + n) / (1 + (df.get(bucket) ?? 0))) + 1);
    }
    return l2normalize(v);
  });
}

export async function encodeTexts(encoder: EncoderId, texts: string[], onBatch?: (done: number) => Promise<void> | void): Promise<Float32Array[]> {
  if (encoder === "hashed-tfidf") {
    const out = hashedTfidf(texts);
    await onBatch?.(texts.length);
    return out;
  }
  const encode = await loadMiniLm();
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    out.push(...(await encode(texts.slice(i, i + BATCH).map((t) => t || " "))));
    await onBatch?.(Math.min(texts.length, i + BATCH));
  }
  return out;
}

export interface EmbeddingJobPayload {
  encoder: EncoderId;
  sourceColumns: string[];
}

/** Embeds every row of the job's dataset that doesn't have a vector in this
 * space yet. TF-IDF's IDF depends on the whole corpus, so it always
 * recomputes every row. */
export async function runEmbeddingJob(jobId: string): Promise<void> {
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { dataset: true } });
  const log = new JobLogger();
  const payload = job.payload as unknown as EmbeddingJobPayload | null;
  const fail = async (message: string) => {
    log.add("error", message);
    await prisma.job.update({ where: { id: jobId }, data: { status: JobStatus.FAILED, finishedAt: new Date(), errorLog: { message }, logs: log.toJson() } });
  };
  if (!job.datasetId || !payload || !isEncoderId(payload.encoder)) return fail("Job is missing its dataset or encoder.");

  const key = embeddingKey(payload.encoder, payload.sourceColumns);
  const encoderName = ENCODERS.find((e) => e.id === payload.encoder)!.name;
  log.add("info", `Encoder: ${encoderName} · source columns: ${payload.sourceColumns.join(", ")}`);
  await prisma.job.update({ where: { id: jobId }, data: { status: JobStatus.RUNNING, logs: log.toJson() } });

  try {
    const rows = await prisma.datasetRow.findMany({ where: { datasetId: job.datasetId }, orderBy: { rowIndex: "asc" } });
    let todo = rows;
    if (payload.encoder === "hashed-tfidf") {
      await prisma.rowEmbedding.deleteMany({ where: { datasetId: job.datasetId, key } });
    } else {
      const have = new Set(
        (await prisma.rowEmbedding.findMany({ where: { datasetId: job.datasetId, key }, select: { datasetRowId: true } })).map((r) => r.datasetRowId),
      );
      todo = rows.filter((r) => !have.has(r.id));
      if (have.size) log.add("info", `${plural(have.size, "row")} already embedded, skipping them`);
    }
    await prisma.job.update({ where: { id: jobId }, data: { totalItems: rows.length, completedItems: rows.length - todo.length } });
    if (payload.encoder === "minilm-l6-v2") log.add("info", "Loading all-MiniLM-L6-v2 (first run downloads ~90 MB)…");

    const texts = todo.map((r) => buildSourceState(r.data as Record<string, unknown>, payload.sourceColumns).text);
    let lastCancelCheck = 0;
    let cancelled = false;
    const vectors = await encodeTexts(payload.encoder, texts, async (done) => {
      await prisma.job.update({ where: { id: jobId }, data: { completedItems: rows.length - todo.length + done, logs: log.toJson() } });
      if (done - lastCancelCheck >= 256) {
        lastCancelCheck = done;
        const fresh = await prisma.job.findUnique({ where: { id: jobId }, select: { status: true } });
        if (fresh?.status === JobStatus.CANCELLED) cancelled = true;
      }
    });
    if (cancelled) {
      log.add("warning", "Cancelled. No embeddings were saved from this run.");
      await prisma.job.update({ where: { id: jobId }, data: { finishedAt: new Date(), logs: log.toJson() } });
      return;
    }

    for (let i = 0; i < todo.length; i += 500) {
      await prisma.rowEmbedding.createMany({
        data: todo.slice(i, i + 500).map((r, k) => ({ datasetId: job.datasetId!, datasetRowId: r.id, key, vector: vectorToBytes(vectors[i + k]) })),
        skipDuplicates: true,
      });
    }
    log.add("success", `Embedded ${plural(todo.length, "row")} (${vectors[0]?.length ?? 0}-d)`);
    await prisma.job.update({
      where: { id: jobId },
      data: { status: JobStatus.COMPLETED, completedItems: rows.length, finishedAt: new Date(), logs: log.toJson() },
    });
    await logActivity({
      workspaceId: job.workspaceId,
      category: "research",
      action: "embeddings.completed",
      summary: `Computed ${encoderName} embeddings for ${plural(rows.length, "row")}`,
      dataset: { id: job.datasetId, name: job.dataset!.filename },
      metadata: { jobId, key },
    });
  } catch (err) {
    await fail(`Embedding failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
