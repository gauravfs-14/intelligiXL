import type { EncoderId } from "@/lib/embeddings/encoders";
import type { AnnotationQuality, SimulationResult, StrategyRun } from "@/lib/review-selection";

/** Client-safe shapes for saved Evaluation Lab experiments. */

export interface ExperimentConfig {
  strategies: StrategyRun[];
  budgets: number[];
  seeds: number;
  resamples: number;
  baseline: string;
  /** "column" or a ComparisonRun id: whose annotations are reviewed. */
  primary: string;
  /** Peer annotators; omitted = every other annotator on the version. */
  peers?: string[];
  encoder: EncoderId | null;
}

export interface ExperimentResults {
  simulation: SimulationResult;
  primaryModel: string;
  peerModels: string[];
  /** Quality of the primary annotator on the scored rows. */
  quality: AnnotationQuality;
  /** Rows left out because they had no usable reference label. */
  droppedNoGold: number;
  embeddingCoverage: number;
  durationMs: number;
}

export interface ExperimentDto {
  id: string;
  workspaceId: string;
  smartColumnId: string;
  smartColumnVersionId: string;
  name: string;
  status: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  config: ExperimentConfig;
  results: ExperimentResults | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
