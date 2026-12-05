/** Client-safe catalog of sentence encoders. Embeddings only feed the
 * diversity terms of review selection, never the annotating model, so a
 * small fixed encoder is enough and keeps runs reproducible. */

export type EncoderId = "minilm-l6-v2" | "hashed-tfidf";

export interface EncoderInfo {
  id: EncoderId;
  name: string;
  description: string;
  dim: number;
}

export const ENCODERS: EncoderInfo[] = [
  {
    id: "minilm-l6-v2",
    name: "all-MiniLM-L6-v2",
    description: "Sentence-transformers MiniLM (384-d), run locally with ONNX. Downloads ~90 MB on first use.",
    dim: 384,
  },
  {
    id: "hashed-tfidf",
    name: "Hashed TF-IDF",
    description: "Word and bigram TF-IDF hashed to 1,024 dimensions. No download, lexical similarity only.",
    dim: 1024,
  },
];

export const DEFAULT_ENCODER: EncoderId = "minilm-l6-v2";

export function isEncoderId(id: string): id is EncoderId {
  return ENCODERS.some((e) => e.id === id);
}

/** Identifies an embedding space: the encoder plus the exact source columns
 * whose text was embedded, in order. */
export function embeddingKey(encoder: EncoderId, sourceColumns: string[]): string {
  return `${encoder}|${sourceColumns.join("\u001f")}`;
}

export function parseEmbeddingKey(key: string): { encoder: string; sourceColumns: string[] } {
  const [encoder, cols = ""] = key.split("|");
  return { encoder, sourceColumns: cols ? cols.split("\u001f") : [] };
}
