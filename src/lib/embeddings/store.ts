import { prisma } from "@/lib/prisma";

export function vectorToBytes(v: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(v.byteLength);
  out.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  return out;
}

export function bytesToVector(b: Uint8Array): Float32Array {
  // Copy: the driver's buffer may not be 4-byte aligned.
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer);
}

/** Embeddings for a dataset in one space, keyed by row id. */
export async function loadEmbeddings(datasetId: string, key: string): Promise<Map<string, Float32Array>> {
  const rows = await prisma.rowEmbedding.findMany({ where: { datasetId, key }, select: { datasetRowId: true, vector: true } });
  return new Map(rows.map((r) => [r.datasetRowId, bytesToVector(r.vector)]));
}

export async function countEmbeddings(datasetId: string, key: string): Promise<number> {
  return prisma.rowEmbedding.count({ where: { datasetId, key } });
}
