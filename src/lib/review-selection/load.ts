import { prisma } from "@/lib/prisma";
import { PredictionStatus } from "@/generated/prisma/client";
import { modelDisplayName } from "@/lib/decision-models/catalog";
import { embeddingKey, type EncoderId } from "@/lib/embeddings/encoders";
import { loadEmbeddings } from "@/lib/embeddings/store";
import { ApiError } from "@/lib/api/respond";
import { alignProbabilities, labelIndex, resolveReference, versionLabels } from "./labels";
import type { ReviewItem, SelectionInput } from "./types";

/** "column" = the Smart Column's own model; otherwise a ComparisonRun id. */
export type AnnotatorRef = "column" | string;

export interface LoadOptions {
  /** Whose labels are being reviewed. Defaults to the column's model. */
  primary?: AnnotatorRef;
  /** Other annotators to use as peers. Omitted = every other annotator. */
  peers?: AnnotatorRef[];
  encoder?: EncoderId | null;
}

export interface AnnotatorInfo {
  ref: AnnotatorRef;
  model: string;
  provider: string;
  identifier: string;
  /** Rows with a usable answer from this annotator. */
  answered: number;
}

interface Answer {
  predictionId: string | null;
  label: number;
  probs: number[];
}

export interface LoadedColumn {
  smartColumn: { id: string; name: string; type: string; datasetId: string; workspaceId: string; referenceColumn: string | null };
  version: { id: string; versionNumber: number; modelProvider: string; modelIdentifier: string; sourceColumns: string[] };
  input: SelectionInput;
  /** Gold label index per item (aligned with input.items), -1 when unknown. */
  gold: number[];
  /** Row id per item. */
  rowIds: string[];
  /** Gold label index for every row of the dataset (-1 = none/unmatched). */
  goldByRow: Map<string, number>;
  /** Raw reference-column value for every row. */
  rawReference: Map<string, unknown>;
  /** Rows the primary annotator has no usable answer for. */
  excluded: number;
  primary: AnnotatorInfo;
  peers: AnnotatorInfo[];
  /** Every annotator on the version, including unused ones. */
  annotators: AnnotatorInfo[];
  /** Label index per annotator ref and row id, for agreement and quality. */
  answers: Map<AnnotatorRef, Map<string, { label: number; probs: number[] }>>;
  embeddingKey: string | null;
  embeddingCoverage: number;
  /** Reviewer decisions already recorded, by prediction id. */
  reviews: Map<string, { status: string; value: string | null }>;
}

/** Everything review selection and evaluation need for one Smart Column's
 * active version, aligned into index space. Items are the rows the primary
 * annotator answered; a peer that failed on a row doesn't vote on it. When
 * the primary is the column's own model, item ids are prediction ids (what
 * reviews attach to); otherwise they are row ids. */
export async function loadColumnForSelection(smartColumnId: string, options: LoadOptions = {}): Promise<LoadedColumn> {
  const sc = await prisma.smartColumn.findUnique({ where: { id: smartColumnId } });
  if (!sc) throw new ApiError(404, "Smart Column not found.");
  if (!sc.activeVersionId) throw new ApiError(409, "This Smart Column has no active version yet.");
  const version = await prisma.smartColumnVersion.findUniqueOrThrow({ where: { id: sc.activeVersionId } });
  const labels = versionLabels(sc.type, version.labels);

  const [rows, predictions, runs] = await Promise.all([
    prisma.datasetRow.findMany({ where: { datasetId: sc.datasetId }, orderBy: { rowIndex: "asc" }, select: { id: true, rowIndex: true, data: true } }),
    prisma.prediction.findMany({ where: { smartColumnVersionId: version.id }, include: { review: true } }),
    prisma.comparisonRun.findMany({ where: { smartColumnVersionId: version.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const runPredictions = await Promise.all(
    runs.map((r) =>
      prisma.comparisonPrediction.findMany({
        where: { comparisonRunId: r.id, status: PredictionStatus.SUCCESS },
        select: { id: true, datasetRowId: true, predictedLabel: true, probabilities: true },
      }),
    ),
  );

  const toAnswers = (ps: { id: string; datasetRowId: string; predictedLabel: string | null; probabilities: unknown }[], keepId: boolean) => {
    const m = new Map<string, Answer>();
    for (const p of ps) {
      const probs = alignProbabilities(sc.type, labels, p.probabilities);
      const label = labelIndex(labels, p.predictedLabel);
      if (probs && label >= 0) m.set(p.datasetRowId, { predictionId: keepId ? p.id : null, label, probs });
    }
    return m;
  };
  const sources = new Map<AnnotatorRef, Map<string, Answer>>();
  sources.set("column", toAnswers(predictions.filter((p) => p.status === PredictionStatus.SUCCESS), true));
  runs.forEach((r, k) => sources.set(r.id, toAnswers(runPredictions[k], false)));

  const info = (ref: AnnotatorRef): AnnotatorInfo => {
    const run = runs.find((r) => r.id === ref);
    const provider = run?.modelProvider ?? version.modelProvider;
    const identifier = run?.modelIdentifier ?? version.modelIdentifier;
    return { ref, model: modelDisplayName(provider, identifier), provider, identifier, answered: sources.get(ref)?.size ?? 0 };
  };

  const primaryRef = options.primary ?? "column";
  if (!sources.has(primaryRef)) throw new ApiError(422, "The primary annotator isn't a run on this column's active version.");
  const peerRefs = (options.peers ?? [...sources.keys()]).filter((r) => r !== primaryRef && sources.has(r));
  const primary = sources.get(primaryRef)!;
  const peerNames = new Map(peerRefs.map((r) => [r, info(r).model]));

  const key = options.encoder ? embeddingKey(options.encoder, version.sourceColumns) : null;
  const vectors = key ? await loadEmbeddings(sc.datasetId, key) : new Map<string, Float32Array>();
  const mapping = (sc.referenceMapping ?? null) as Record<string, string> | null;

  const goldByRow = new Map<string, number>();
  const rawReference = new Map<string, unknown>();
  for (const row of rows) {
    const raw = sc.referenceColumn ? (row.data as Record<string, unknown>)[sc.referenceColumn] : undefined;
    rawReference.set(row.id, raw);
    goldByRow.set(row.id, sc.referenceColumn ? resolveReference(sc.type, labels, raw, mapping) : -1);
  }

  const items: ReviewItem[] = [];
  const gold: number[] = [];
  const rowIds: string[] = [];
  for (const row of rows) {
    const a = primary.get(row.id);
    if (!a) continue;
    const peers: ReviewItem["peers"] = [];
    for (const ref of peerRefs) {
      const q = sources.get(ref)!.get(row.id);
      if (q) peers.push({ model: peerNames.get(ref)!, probs: q.probs });
    }
    items.push({ id: a.predictionId ?? row.id, rowIndex: row.rowIndex, predicted: a.label, probs: a.probs, peers, embedding: vectors.get(row.id) });
    rowIds.push(row.id);
    gold.push(goldByRow.get(row.id)!);
  }

  const reviews = new Map<string, { status: string; value: string | null }>();
  for (const p of predictions) if (p.review) reviews.set(p.id, { status: p.review.status, value: p.review.reviewedValue });

  return {
    smartColumn: { id: sc.id, name: sc.name, type: sc.type, datasetId: sc.datasetId, workspaceId: sc.workspaceId, referenceColumn: sc.referenceColumn },
    version: {
      id: version.id,
      versionNumber: version.versionNumber,
      modelProvider: version.modelProvider,
      modelIdentifier: version.modelIdentifier,
      sourceColumns: version.sourceColumns,
    },
    input: { labels, items },
    gold,
    rowIds,
    goldByRow,
    rawReference,
    excluded: rows.length - items.length,
    primary: info(primaryRef),
    peers: peerRefs.map(info),
    annotators: [...sources.keys()].map(info),
    answers: new Map([...sources].map(([ref, m]) => [ref, new Map([...m].map(([rowId, a]) => [rowId, { label: a.label, probs: a.probs }]))])),
    embeddingKey: key,
    embeddingCoverage: items.length ? items.filter((i) => i.embedding).length / items.length : 0,
    reviews,
  };
}

/** Restricts a loaded column to rows with a gold label, for scoring. */
export function withGoldOnly(loaded: LoadedColumn): { input: SelectionInput; gold: number[]; rowIds: string[]; dropped: number } {
  const keep = loaded.gold.map((g, i) => (g >= 0 ? i : -1)).filter((i) => i >= 0);
  return {
    input: { labels: loaded.input.labels, items: keep.map((i) => loaded.input.items[i]) },
    gold: keep.map((i) => loaded.gold[i]),
    rowIds: keep.map((i) => loaded.rowIds[i]),
    dropped: loaded.gold.length - keep.length,
  };
}
