import { annotationQuality, cohensKappa, jsd, mean, type AnnotationQuality } from "@/lib/review-selection";
import type { AnnotatorInfo, LoadedColumn } from "@/lib/review-selection/load";

export interface AnnotatorQuality extends AnnotatorInfo {
  /** Rows scored: answered by this annotator and with a gold label. */
  scored: number;
  quality: AnnotationQuality | null;
}

export interface PairAgreement {
  a: string;
  b: string;
  /** Rows both answered. */
  n: number;
  agreement: number | null;
  kappa: number | null;
  meanJsd: number | null;
  /** When both are wrong on a row, how often they make the same mistake. */
  sharedErrorRate: number | null;
  /** Accuracy on rows where they agree / disagree (needs gold). */
  accuracyWhenAgree: number | null;
  accuracyWhenDisagree: number | null;
}

export interface EvaluationSummary {
  labels: string[];
  referenceColumn: string | null;
  rows: number;
  /** Rows with a reference label that matched an option. */
  withReference: number;
  /** Distinct raw reference values that matched no option. */
  unmatchedReference: { value: string; count: number }[];
  annotators: AnnotatorQuality[];
  agreement: PairAgreement[];
  /** Gold label distribution. */
  goldDistribution: { label: string; count: number }[];
}

/** Model quality against the reference column, per annotator, plus pairwise
 * agreement. `loaded` should come from loadColumnForSelection with every
 * annotator available. */
export function summarizeEvaluation(loaded: LoadedColumn): EvaluationSummary {
  const labels = loaded.input.labels;
  const { goldByRow, rawReference } = loaded;

  // Unmatched reference values, over every row that has one.
  const unmatched = new Map<string, number>();
  let withReference = 0;
  for (const [rowId, raw] of rawReference) {
    const g = goldByRow.get(rowId);
    if (raw === null || raw === undefined || String(raw).trim() === "") continue;
    if (g !== undefined && g >= 0) withReference += 1;
    else unmatched.set(String(raw), (unmatched.get(String(raw)) ?? 0) + 1);
  }

  const annotators: AnnotatorQuality[] = loaded.annotators.map((a) => {
    const answers = loaded.answers.get(a.ref)!;
    const gold: number[] = [];
    const pred: number[] = [];
    const probs: number[][] = [];
    for (const [rowId, ans] of answers) {
      const g = goldByRow.get(rowId);
      if (g === undefined || g < 0) continue;
      gold.push(g);
      pred.push(ans.label);
      probs.push(ans.probs);
    }
    return { ...a, scored: gold.length, quality: gold.length ? annotationQuality(labels, gold, pred, probs) : null };
  });

  const agreement: PairAgreement[] = [];
  const refs = loaded.annotators;
  for (let i = 0; i < refs.length; i++) {
    for (let j = i + 1; j < refs.length; j++) {
      const A = loaded.answers.get(refs[i].ref)!;
      const B = loaded.answers.get(refs[j].ref)!;
      const la: number[] = [];
      const lb: number[] = [];
      const js: number[] = [];
      let bothWrong = 0;
      let sameWrong = 0;
      let agreeN = 0;
      let agreeRight = 0;
      let disagreeN = 0;
      let disagreeRight = 0;
      for (const [rowId, a] of A) {
        const b = B.get(rowId);
        if (!b) continue;
        la.push(a.label);
        lb.push(b.label);
        js.push(jsd(a.probs, b.probs));
        const g = goldByRow.get(rowId);
        if (g === undefined || g < 0) continue;
        if (a.label === b.label) {
          agreeN += 1;
          if (a.label === g) agreeRight += 1;
        } else {
          disagreeN += 1;
          // "Right" when disagreeing = at least one of them is right.
          if (a.label === g || b.label === g) disagreeRight += 1;
        }
        if (a.label !== g && b.label !== g) {
          bothWrong += 1;
          if (a.label === b.label) sameWrong += 1;
        }
      }
      agreement.push({
        a: refs[i].model,
        b: refs[j].model,
        n: la.length,
        agreement: la.length ? la.filter((x, k) => x === lb[k]).length / la.length : null,
        kappa: cohensKappa(la, lb, labels.length),
        meanJsd: js.length ? mean(js) : null,
        sharedErrorRate: bothWrong ? sameWrong / bothWrong : null,
        accuracyWhenAgree: agreeN ? agreeRight / agreeN : null,
        accuracyWhenDisagree: disagreeN ? disagreeRight / disagreeN : null,
      });
    }
  }

  const counts = new Array<number>(labels.length).fill(0);
  for (const g of goldByRow.values()) if (g >= 0) counts[g] += 1;

  return {
    labels,
    referenceColumn: loaded.smartColumn.referenceColumn,
    rows: rawReference.size,
    withReference,
    unmatchedReference: [...unmatched].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, 50),
    annotators,
    agreement,
    goldDistribution: labels.map((label, i) => ({ label, count: counts[i] })),
  };
}
