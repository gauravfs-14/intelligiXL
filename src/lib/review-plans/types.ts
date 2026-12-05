import type { Reason, ItemSignals } from "@/lib/review-selection/types";

/** Client-safe shapes for frozen review queues. */

export interface ReviewPlanItem {
  predictionId: string;
  rowIndex: number;
  rank: number;
  score: number;
  risk: number;
  priority: "high" | "medium" | "low";
  reasons: Reason[];
  signals: ItemSignals;
  /** Peer models' top labels on this row, for the review card. */
  peerLabels: { model: string; label: string; probability: number }[];
}

export interface ReviewPlanProgress {
  reviewed: number;
  confirmed: number;
  corrected: number;
  skipped: number;
}

export interface ReviewPlanDto {
  id: string;
  smartColumnId: string;
  smartColumnVersionId: string;
  strategy: string;
  params: Record<string, unknown>;
  budget: number;
  seed: number;
  peerRunIds: string[];
  embeddingKey: string | null;
  items: ReviewPlanItem[];
  createdAt: string;
  progress: ReviewPlanProgress;
  /** Rows available to select from when the plan was made. */
  poolSize?: number;
  peerModels?: string[];
}
