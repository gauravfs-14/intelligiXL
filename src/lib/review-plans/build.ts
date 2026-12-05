import { prisma } from "@/lib/prisma";
import { Prisma, ReviewStatus } from "@/generated/prisma/client";
import { argmax, normalize, selectForReview, strategyUnavailableReason, getStrategy, type StrategyId, type StrategyParams } from "@/lib/review-selection";
import { loadColumnForSelection } from "@/lib/review-selection/load";
import type { EncoderId } from "@/lib/embeddings/encoders";
import { ApiError } from "@/lib/api/respond";
import type { ReviewPlanDto, ReviewPlanItem, ReviewPlanProgress } from "./types";

export interface BuildPlanOptions {
  strategy: StrategyId;
  /** Number of records to review. */
  budget: number;
  seed?: number;
  params?: StrategyParams;
  /** ComparisonRun ids; omitted = all runs on the active version. */
  peerRunIds?: string[];
  encoder?: EncoderId | null;
  /** Leave out predictions a person already confirmed or corrected. */
  excludeReviewed?: boolean;
}

/** Selects records for review on a column's active version. Reviews attach
 * to predictions, so the column's own model is always the primary here. */
export async function buildReviewPlan(smartColumnId: string, options: BuildPlanOptions) {
  const loaded = await loadColumnForSelection(smartColumnId, { primary: "column", peers: options.peerRunIds, encoder: options.encoder ?? null });
  const def = getStrategy(options.strategy);
  const excludeReviewed = options.excludeReviewed ?? true;
  const done = (id: string) => {
    const r = loaded.reviews.get(id);
    return r?.status === ReviewStatus.CONFIRMED || r?.status === ReviewStatus.CORRECTED;
  };
  const input = excludeReviewed ? { labels: loaded.input.labels, items: loaded.input.items.filter((i) => !done(i.id)) } : loaded.input;
  if (!input.items.length) throw new ApiError(409, "There's nothing left to review on this column.");

  const unavailable = strategyUnavailableReason(def, input);
  if (unavailable && def.requires.embeddings) throw new ApiError(409, unavailable);

  const result = selectForReview(options.strategy, input, { budget: options.budget, seed: options.seed ?? 0, params: options.params });
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const items: ReviewPlanItem[] = result.items.map((sel) => {
    const item = byId.get(sel.id)!;
    return {
      predictionId: sel.id,
      rowIndex: sel.rowIndex,
      rank: sel.rank,
      score: sel.score,
      risk: sel.risk,
      priority: sel.priority,
      reasons: sel.reasons,
      signals: sel.signals,
      peerLabels: item.peers.map((p) => {
        const q = normalize(p.probs);
        const top = argmax(q);
        return { model: p.model, label: input.labels[top], probability: q[top] };
      }),
    };
  });
  return {
    loaded,
    result,
    items,
    poolSize: input.items.length,
    warning: unavailable,
  };
}

export async function planProgress(items: { predictionId: string }[]): Promise<ReviewPlanProgress> {
  const reviews = await prisma.review.findMany({
    where: { predictionId: { in: items.map((i) => i.predictionId) } },
    select: { status: true },
  });
  const count = (s: ReviewStatus) => reviews.filter((r) => r.status === s).length;
  const confirmed = count(ReviewStatus.CONFIRMED);
  const corrected = count(ReviewStatus.CORRECTED);
  return { reviewed: confirmed + corrected, confirmed, corrected, skipped: count(ReviewStatus.SKIPPED) };
}

export function planToDto(
  plan: {
    id: string;
    smartColumnId: string;
    smartColumnVersionId: string;
    strategy: string;
    params: Prisma.JsonValue;
    budget: number;
    seed: number;
    peerRunIds: string[];
    embeddingKey: string | null;
    items: Prisma.JsonValue;
    createdAt: Date;
  },
  progress: ReviewPlanProgress,
): ReviewPlanDto {
  return {
    ...plan,
    params: (plan.params ?? {}) as Record<string, unknown>,
    items: plan.items as unknown as ReviewPlanItem[],
    createdAt: plan.createdAt.toISOString(),
    progress,
  };
}
