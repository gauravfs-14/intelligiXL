import { argmax, mean, normalize, quantile, rng } from "./math";

/** Offline, simulated review: the gold label plays a perfect reviewer, so
 * every selected record whose annotation is wrong gets corrected, and every
 * other record keeps its machine label. That isolates the quality of the
 * selection from reviewer error. */

export interface ReviewCurvePoint {
  /** Fraction of the dataset reviewed. */
  budget: number;
  /** Records reviewed. */
  reviewed: number;
  errorsFound: number;
  /** ER@B: share of all annotation errors that review caught. */
  errorRecall: number | null;
  /** Share of reviewed records that were actually wrong. */
  precision: number | null;
  /** Accuracy of the dataset after the reviewed errors are corrected. */
  postAccuracy: number;
  /** Human reviews per error corrected. */
  hpec: number | null;
  /** Mean per-gold-class error recall, over classes that have errors. */
  macroErrorRecall: number | null;
}

/** `isError[i]` for record i; `selected` is a set of record indices. */
export function curvePoint(isError: boolean[], selected: Iterable<number>, n = isError.length, goldClass?: number[]): ReviewCurvePoint {
  const totalErrors = countTrue(isError);
  let reviewed = 0;
  let found = 0;
  const foundByClass = new Map<number, number>();
  for (const i of selected) {
    reviewed += 1;
    if (isError[i]) {
      found += 1;
      if (goldClass) foundByClass.set(goldClass[i], (foundByClass.get(goldClass[i]) ?? 0) + 1);
    }
  }
  let macro: number | null = null;
  if (goldClass) {
    const errorsByClass = new Map<number, number>();
    isError.forEach((e, i) => e && errorsByClass.set(goldClass[i], (errorsByClass.get(goldClass[i]) ?? 0) + 1));
    const recalls = [...errorsByClass].map(([c, e]) => (foundByClass.get(c) ?? 0) / e);
    macro = recalls.length ? mean(recalls) : null;
  }
  return {
    budget: n ? reviewed / n : 0,
    reviewed,
    errorsFound: found,
    errorRecall: totalErrors ? found / totalErrors : null,
    precision: reviewed ? found / reviewed : null,
    postAccuracy: n ? (n - totalErrors + found) / n : 1,
    hpec: found ? reviewed / found : null,
    macroErrorRecall: macro,
  };
}

/** Area under the error-discovery curve: ∫ ER(b) db by the trapezoid rule
 * over the given (budget, ER) points plus the origin, normalized by the
 * budget span so it reads as the mean ER over that span. Every method must
 * be compared on the same grid. */
export function auedc(points: { budget: number; errorRecall: number | null }[]): number | null {
  const pts = [{ budget: 0, errorRecall: 0 }, ...points.filter((p) => p.errorRecall !== null)]
    .map((p) => ({ b: p.budget, r: p.errorRecall as number }))
    .sort((a, b) => a.b - b.b);
  if (pts.length < 2) return null;
  let area = 0;
  for (let i = 1; i < pts.length; i++) area += ((pts[i].b - pts[i - 1].b) * (pts[i].r + pts[i - 1].r)) / 2;
  const span = pts[pts.length - 1].b;
  return span > 0 ? area / span : null;
}

/** ER of a perfect selector (all errors first) and of random selection in
 * expectation, at budget fraction b with error rate ε. */
export function oracleRecall(b: number, errorRate: number): number {
  return errorRate > 0 ? Math.min(1, b / errorRate) : 1;
}
export function randomRecall(b: number): number {
  return Math.min(1, b);
}

/** (AUEDC − random) / (oracle − random): 0 = random, 1 = perfect. Comparable
 * across datasets whose base error rates differ. */
export function normalizedAuedc(value: number | null, budgets: number[], errorRate: number): number | null {
  if (value === null) return null;
  const o = auedc(budgets.map((b) => ({ budget: b, errorRecall: oracleRecall(b, errorRate) })));
  const r = auedc(budgets.map((b) => ({ budget: b, errorRecall: randomRecall(b) })));
  if (o === null || r === null || o - r <= 1e-12) return null;
  return (value - r) / (o - r);
}

/** Rank-based AUROC of a risk score for detecting annotation errors
 * (Mann–Whitney U, ties counted half). Budget-free. */
export function errorDetectionAuroc(score: number[], isError: boolean[]): number | null {
  const idx = score.map((s, i) => ({ s, e: isError[i] })).sort((a, b) => a.s - b.s);
  const pos = countTrue(isError);
  const neg = isError.length - pos;
  if (!pos || !neg) return null;
  let rankSum = 0;
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].s === idx[i].s) j++;
    const avgRank = (i + j + 2) / 2;
    for (let k = i; k <= j; k++) if (idx[k].e) rankSum += avgRank;
    i = j + 1;
  }
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Average precision of a risk score for detecting errors. */
export function errorDetectionAp(score: number[], isError: boolean[]): number | null {
  const pos = countTrue(isError);
  if (!pos) return null;
  const order = score.map((s, i) => ({ s, e: isError[i] })).sort((a, b) => b.s - a.s);
  let hits = 0;
  let sum = 0;
  order.forEach((o, k) => {
    if (o.e) {
      hits += 1;
      sum += hits / (k + 1);
    }
  });
  return sum / pos;
}

// --- Annotation quality -------------------------------------------------------

export interface ClassMetrics {
  label: string;
  support: number;
  predicted: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface CalibrationBin {
  lo: number;
  hi: number;
  count: number;
  confidence: number | null;
  accuracy: number | null;
}

export interface AnnotationQuality {
  n: number;
  accuracy: number;
  errors: number;
  macroF1: number;
  /** Top-label expected calibration error, 15 equal-width bins. */
  ece: number;
  /** Multi-class Brier score, Σ_k (p_k − y_k)², in [0, 2]. */
  brier: number;
  /** Mean negative log-likelihood of the gold label, nats, p floored at 1e-12. */
  nll: number;
  perClass: ClassMetrics[];
  /** confusion[gold][predicted]. */
  confusion: number[][];
  reliability: CalibrationBin[];
}

export function annotationQuality(labels: string[], gold: number[], predicted: number[], probs: number[][], bins = 15): AnnotationQuality {
  const n = gold.length;
  const k = labels.length;
  const confusion = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  let correct = 0;
  let brier = 0;
  let nll = 0;
  const binAcc = new Array<number>(bins).fill(0);
  const binConf = new Array<number>(bins).fill(0);
  const binCount = new Array<number>(bins).fill(0);

  for (let i = 0; i < n; i++) {
    const p = normalize(probs[i]);
    confusion[gold[i]][predicted[i]] += 1;
    if (gold[i] === predicted[i]) correct += 1;
    for (let c = 0; c < k; c++) brier += (p[c] - (c === gold[i] ? 1 : 0)) ** 2;
    nll -= Math.log(Math.max(1e-12, p[gold[i]]));
    const top = argmax(p);
    const conf = p[top];
    const b = Math.min(bins - 1, Math.floor(conf * bins));
    binCount[b] += 1;
    binConf[b] += conf;
    binAcc[b] += top === gold[i] ? 1 : 0;
  }

  const perClass: ClassMetrics[] = labels.map((label, c) => {
    const tp = confusion[c][c];
    const support = confusion[c].reduce((a, b) => a + b, 0);
    const predictedCount = confusion.reduce((a, row) => a + row[c], 0);
    const precision = predictedCount ? tp / predictedCount : null;
    const recall = support ? tp / support : null;
    const f1 = precision !== null && recall !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : precision !== null || recall !== null ? 0 : null;
    return { label, support, predicted: predictedCount, precision, recall, f1 };
  });
  const present = perClass.filter((c) => c.support > 0 || c.predicted > 0);

  let ece = 0;
  const reliability: CalibrationBin[] = [];
  for (let b = 0; b < bins; b++) {
    const cnt = binCount[b];
    if (cnt) ece += (cnt / n) * Math.abs(binAcc[b] / cnt - binConf[b] / cnt);
    reliability.push({ lo: b / bins, hi: (b + 1) / bins, count: cnt, confidence: cnt ? binConf[b] / cnt : null, accuracy: cnt ? binAcc[b] / cnt : null });
  }

  return {
    n,
    accuracy: n ? correct / n : 0,
    errors: n - correct,
    macroF1: present.length ? mean(present.map((c) => c.f1 ?? 0)) : 0,
    ece,
    brier: n ? brier / n : 0,
    nll: n ? nll / n : 0,
    perClass,
    confusion,
    reliability,
  };
}

/** Cohen's κ between two annotators' labels. */
export function cohensKappa(a: number[], b: number[], k: number): number | null {
  const n = a.length;
  if (!n) return null;
  const pa = new Array<number>(k).fill(0);
  const pb = new Array<number>(k).fill(0);
  let agree = 0;
  for (let i = 0; i < n; i++) {
    pa[a[i]] += 1 / n;
    pb[b[i]] += 1 / n;
    if (a[i] === b[i]) agree += 1;
  }
  const po = agree / n;
  const pe = pa.reduce((s, v, c) => s + v * pb[c], 0);
  return pe >= 1 ? null : (po - pe) / (1 - pe);
}

// --- Uncertainty ------------------------------------------------------------

export interface Interval {
  mean: number;
  lo: number;
  hi: number;
}

/** Percentile bootstrap over records. `stat` receives the resampled
 * indices; the same `seed` gives the same resamples, which is what makes
 * `pairedBootstrap` paired. */
export function bootstrap(n: number, stat: (indices: Int32Array) => number | null, options: { resamples?: number; seed?: number; alpha?: number } = {}): Interval | null {
  const { resamples = 1000, seed = 7, alpha = 0.05 } = options;
  const full = stat(Int32Array.from({ length: n }, (_, i) => i));
  if (full === null || !n) return null;
  const random = rng(seed);
  const values: number[] = [];
  const idx = new Int32Array(n);
  for (let r = 0; r < resamples; r++) {
    for (let i = 0; i < n; i++) idx[i] = Math.floor(random() * n);
    const v = stat(idx);
    if (v !== null && Number.isFinite(v)) values.push(v);
  }
  if (!values.length) return null;
  return { mean: full, lo: quantile(values, alpha / 2), hi: quantile(values, 1 - alpha / 2) };
}

export interface PairedComparison {
  /** Observed difference a − b. */
  delta: number;
  lo: number;
  hi: number;
  /** Two-sided bootstrap p-value for H0: no difference. */
  p: number;
}

/** Paired bootstrap of a − b over the same resampled records. */
export function pairedBootstrap(
  n: number,
  statA: (indices: Int32Array) => number | null,
  statB: (indices: Int32Array) => number | null,
  options: { resamples?: number; seed?: number; alpha?: number } = {},
): PairedComparison | null {
  const { resamples = 1000, seed = 7, alpha = 0.05 } = options;
  const all = Int32Array.from({ length: n }, (_, i) => i);
  const a0 = statA(all);
  const b0 = statB(all);
  if (a0 === null || b0 === null || !n) return null;
  const random = rng(seed);
  const deltas: number[] = [];
  const idx = new Int32Array(n);
  for (let r = 0; r < resamples; r++) {
    for (let i = 0; i < n; i++) idx[i] = Math.floor(random() * n);
    const a = statA(idx);
    const b = statB(idx);
    if (a !== null && b !== null) deltas.push(a - b);
  }
  if (!deltas.length) return null;
  const le = deltas.filter((d) => d <= 0).length / deltas.length;
  const ge = deltas.filter((d) => d >= 0).length / deltas.length;
  return { delta: a0 - b0, lo: quantile(deltas, alpha / 2), hi: quantile(deltas, 1 - alpha / 2), p: Math.min(1, 2 * Math.min(le, ge)) };
}

/** ER of a fixed selection on a bootstrap resample of records. */
export function resampledErrorRecall(isError: boolean[], selectedMask: Uint8Array) {
  return (indices: Int32Array): number | null => {
    let errors = 0;
    let found = 0;
    for (const i of indices) {
      if (isError[i]) {
        errors += 1;
        if (selectedMask[i]) found += 1;
      }
    }
    return errors ? found / errors : null;
  };
}

function countTrue(xs: boolean[]): number {
  let c = 0;
  for (const x of xs) if (x) c++;
  return c;
}
