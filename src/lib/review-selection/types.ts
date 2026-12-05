import type { Vector } from "./math";

/** One machine-annotated record that could be sent to a human. Every
 * distribution is aligned to `SelectionInput.labels` by index. */
export interface ReviewItem {
  /** Stable id: the prediction id in the app, the row key in the CLI. */
  id: string;
  rowIndex: number;
  /** Index into `labels` of the annotation a reviewer would check. For
   * Rating columns this is the nearest level, not necessarily the argmax. */
  predicted: number;
  /** The annotating (primary) model's distribution. */
  probs: number[];
  /** The same question answered by other models on the same row. */
  peers: { model: string; probs: number[] }[];
  /** Unit-norm sentence embedding of the source text, when computed. */
  embedding?: Vector;
}

export interface SelectionInput {
  labels: string[];
  items: ReviewItem[];
}

/** Per-item signals, all in [0, 1], higher = more likely wrong. */
export interface ItemSignals {
  /** 1 − p(ŷ) under the primary model. Equals 1 − max p for Choice. */
  leastConfidence: number;
  /** 1 − (p₍₁₎ − p₍₂₎). */
  margin: number;
  /** H(p) / log₂ K. */
  entropy: number;
  /** IntelligiXL/TypeSafe confidence, (K·p_max − 1)/(K − 1). Lower = riskier. */
  concentration: number;
  /** Share of peer models whose top label differs from ŷ. 0 without peers. */
  labelDissent: number;
  /** Generalized JSD across primary + peers, normalized. 0 without peers. */
  jsd: number;
  /** 1 − p̄(ŷ): the committee's probability that the annotation is wrong,
   * with p̄ the equal-weight mixture of every model's distribution. Reduces
   * to leastConfidence when there are no peers. */
  committeeRisk: number;
}

export type ReasonCode =
  | "low-confidence"
  | "low-margin"
  | "high-entropy"
  | "label-disagreement"
  | "distribution-disagreement"
  | "committee-doubt"
  | "diverse"
  | "class-coverage"
  | "random";

export interface Reason {
  code: ReasonCode;
  /** The signal value that triggered it, for the UI to format. */
  value?: number;
  /** e.g. the dissenting model and its label, or the class being covered. */
  detail?: string;
}

export interface SelectedItem {
  id: string;
  rowIndex: number;
  /** 1-based review order. */
  rank: number;
  /** The quantity the strategy maximized when it chose this item. */
  score: number;
  /** Estimated probability the annotation is wrong (committee risk). */
  risk: number;
  priority: "high" | "medium" | "low";
  reasons: Reason[];
  signals: ItemSignals;
}

export interface SelectionResult {
  strategy: string;
  budget: number;
  items: SelectedItem[];
  /** Parameters actually used, after defaults and budget adaptation, so a
   * saved review plan or experiment can report exactly what ran. */
  params: Record<string, unknown>;
}
