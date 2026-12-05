import { mean, std } from "./math";
import {
  auedc,
  bootstrap,
  curvePoint,
  errorDetectionAp,
  errorDetectionAuroc,
  normalizedAuedc,
  pairedBootstrap,
  type Interval,
  type PairedComparison,
  type ReviewCurvePoint,
} from "./metrics";
import { computeSignals } from "./signals";
import { getStrategy, selectForReview, strategyUnavailableReason, type StrategyFamily, type StrategyId, type StrategyParams } from "./strategies";
import type { SelectionInput } from "./types";

export const DEFAULT_BUDGETS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5];

export interface StrategyRun {
  id: StrategyId;
  /** Distinguishes two runs of one strategy with different params. */
  key?: string;
  label?: string;
  params?: StrategyParams;
}

export interface SimulationConfig {
  strategies: StrategyRun[];
  /** Budget fractions in (0, 1]. */
  budgets: number[];
  /** Repeats for stochastic strategies (random, k-center). */
  seeds: number;
  resamples: number;
  bootstrapSeed?: number;
  /** Paired comparisons are reported against this run's key. */
  baseline?: string;
}

export const DEFAULT_SIMULATION: Omit<SimulationConfig, "strategies"> = {
  budgets: DEFAULT_BUDGETS,
  seeds: 5,
  resamples: 1000,
  bootstrapSeed: 7,
  baseline: "least-confidence",
};

export interface CurveRow extends ReviewCurvePoint {
  /** Target budget fraction (the realized one is `budget`). */
  target: number;
  errorRecallCi: Interval | null;
  precisionCi: Interval | null;
  postAccuracyCi: Interval | null;
  /** Across seeds, for stochastic strategies. */
  errorRecallSeedStd?: number;
  vsBaseline?: PairedComparison | null;
}

export interface StrategyResult {
  key: string;
  id: StrategyId;
  name: string;
  family: StrategyFamily;
  unavailable?: string;
  curve: CurveRow[];
  auedc: number | null;
  auedcCi: Interval | null;
  normalizedAuedc: number | null;
  auedcVsBaseline?: PairedComparison | null;
  /** Error-detection quality of the strategy's risk score, if it has one. */
  auroc: number | null;
  averagePrecision: number | null;
  params: Record<string, unknown>;
  seeds: number;
}

export interface SimulationResult {
  n: number;
  errors: number;
  errorRate: number;
  budgets: number[];
  baseline: string | null;
  strategies: StrategyResult[];
  /** Oracle and random reference curves. */
  reference: { budget: number; oracle: number; random: number }[];
  config: SimulationConfig;
}

/** Simulated oracle review for every strategy × budget (× seed). Selections
 * are made without looking at gold; gold only scores them afterwards. CIs
 * resample records with each selection held fixed, and every strategy is
 * scored on the same resamples, so differences are paired. */
export function simulateReview(input: SelectionInput, gold: number[], config: SimulationConfig, onProgress?: (done: number, total: number) => void): SimulationResult {
  const n = input.items.length;
  const isError = input.items.map((it, i) => it.predicted !== gold[i]);
  const errors = isError.filter(Boolean).length;
  const budgets = [...new Set(config.budgets.map((b) => Math.min(1, Math.max(0, b))))].sort((a, b) => a - b);
  const counts = budgets.map((b) => Math.max(1, Math.round(b * n)));
  const signals = input.items.map(computeSignals);
  const boot = { resamples: config.resamples, seed: config.bootstrapSeed ?? 7 };

  /** masks[run][budget][seed] */
  const runs = config.strategies.map((run) => ({ run, key: run.key ?? run.id, def: getStrategy(run.id) }));
  const masks = new Map<string, Uint8Array[][]>();
  const params = new Map<string, Record<string, unknown>>();
  const total = runs.length;
  let done = 0;

  for (const { run, key, def } of runs) {
    const reason = strategyUnavailableReason(def, input);
    if (reason && def.requires.embeddings) {
      masks.set(key, []);
      params.set(key, { unavailable: reason });
      onProgress?.(++done, total);
      continue;
    }
    const seedCount = def.stochastic ? Math.max(1, config.seeds) : 1;
    const perBudget: Uint8Array[][] = budgets.map(() => []);
    for (let s = 0; s < seedCount; s++) {
      if (def.nested) {
        const full = selectForReview(run.id, input, { budget: counts[counts.length - 1], seed: s, params: run.params });
        if (s === 0) params.set(key, full.params);
        counts.forEach((c, b) => perBudget[b].push(toMask(n, full.items.slice(0, c).map((it) => indexOfId(input, it.id)))));
      } else {
        counts.forEach((c, b) => {
          const sel = selectForReview(run.id, input, { budget: c, seed: s, params: run.params });
          if (s === 0 && b === counts.length - 1) params.set(key, sel.params);
          perBudget[b].push(toMask(n, sel.items.map((it) => indexOfId(input, it.id))));
        });
      }
    }
    masks.set(key, perBudget);
    onProgress?.(++done, total);
  }

  const erStat = (m: Uint8Array[]) => (idx: Int32Array) => {
    const vals = m.map((mask) => {
      let e = 0;
      let f = 0;
      for (const i of idx) {
        if (!isError[i]) continue;
        e++;
        if (mask[i]) f++;
      }
      return e ? f / e : null;
    });
    return vals.includes(null) ? null : mean(vals as number[]);
  };
  const precisionStat = (m: Uint8Array[]) => (idx: Int32Array) => {
    const vals = m.map((mask) => {
      let r = 0;
      let f = 0;
      for (const i of idx) {
        if (!mask[i]) continue;
        r++;
        if (isError[i]) f++;
      }
      return r ? f / r : null;
    });
    return vals.includes(null) ? null : mean(vals as number[]);
  };
  const postAccStat = (m: Uint8Array[]) => (idx: Int32Array) =>
    mean(
      m.map((mask) => {
        let ok = 0;
        for (const i of idx) if (!isError[i] || mask[i]) ok++;
        return ok / idx.length;
      }),
    );
  const auedcStat = (perBudget: Uint8Array[][]) => (idx: Int32Array) =>
    auedc(budgets.map((b, k) => ({ budget: b, errorRecall: erStat(perBudget[k])(idx) })));

  const baselineKey = config.baseline && masks.get(config.baseline)?.length ? config.baseline : null;
  const baseMasks = baselineKey ? masks.get(baselineKey)! : null;

  const strategies: StrategyResult[] = runs.map(({ run, key, def }) => {
    const perBudget = masks.get(key)!;
    const p = params.get(key) ?? {};
    if (!perBudget.length) {
      return {
        key,
        id: run.id,
        name: run.label ?? def.name,
        family: def.family,
        unavailable: String(p.unavailable),
        curve: [],
        auedc: null,
        auedcCi: null,
        normalizedAuedc: null,
        auroc: null,
        averagePrecision: null,
        params: p,
        seeds: 0,
      };
    }
    const curve: CurveRow[] = budgets.map((target, k) => {
      const seedPoints = perBudget[k].map((mask) => curvePoint(isError, maskIndices(mask), n, gold));
      const avg = averagePoints(seedPoints);
      return {
        ...avg,
        target,
        errorRecallCi: bootstrap(n, erStat(perBudget[k]), boot),
        precisionCi: bootstrap(n, precisionStat(perBudget[k]), boot),
        postAccuracyCi: bootstrap(n, postAccStat(perBudget[k]), boot),
        errorRecallSeedStd: seedPoints.length > 1 ? std(seedPoints.map((pt) => pt.errorRecall ?? 0)) : undefined,
        vsBaseline: baseMasks && key !== baselineKey ? pairedBootstrap(n, erStat(perBudget[k]), erStat(baseMasks[k]), boot) : undefined,
      };
    });
    const area = auedc(curve);
    const score = def.score;
    const riskScores = score ? signals.map(score) : null;
    return {
      key,
      id: run.id,
      name: run.label ?? def.name,
      family: def.family,
      curve,
      auedc: area,
      auedcCi: bootstrap(n, auedcStat(perBudget), boot),
      normalizedAuedc: normalizedAuedc(area, budgets, n ? errors / n : 0),
      auedcVsBaseline: baseMasks && key !== baselineKey ? pairedBootstrap(n, auedcStat(perBudget), auedcStat(baseMasks), boot) : undefined,
      auroc: riskScores ? errorDetectionAuroc(riskScores, isError) : null,
      averagePrecision: riskScores ? errorDetectionAp(riskScores, isError) : null,
      params: p,
      seeds: perBudget[0].length,
    };
  });

  const errorRate = n ? errors / n : 0;
  return {
    n,
    errors,
    errorRate,
    budgets,
    baseline: baselineKey,
    strategies,
    reference: budgets.map((b) => ({ budget: b, oracle: errorRate > 0 ? Math.min(1, b / errorRate) : 1, random: Math.min(1, b) })),
    config,
  };
}

function toMask(n: number, indices: number[]): Uint8Array {
  const m = new Uint8Array(n);
  for (const i of indices) m[i] = 1;
  return m;
}

function* maskIndices(mask: Uint8Array): Generator<number> {
  for (let i = 0; i < mask.length; i++) if (mask[i]) yield i;
}

const idIndex = new WeakMap<SelectionInput, Map<string, number>>();
function indexOfId(input: SelectionInput, id: string): number {
  let m = idIndex.get(input);
  if (!m) {
    m = new Map(input.items.map((it, i) => [it.id, i]));
    idIndex.set(input, m);
  }
  return m.get(id)!;
}

function averagePoints(points: ReviewCurvePoint[]): ReviewCurvePoint {
  if (points.length === 1) return points[0];
  const avg = (f: (p: ReviewCurvePoint) => number | null) => {
    const vals = points.map(f).filter((v): v is number => v !== null);
    return vals.length ? mean(vals) : null;
  };
  return {
    budget: avg((p) => p.budget) ?? 0,
    reviewed: Math.round(avg((p) => p.reviewed) ?? 0),
    errorsFound: avg((p) => p.errorsFound) ?? 0,
    errorRecall: avg((p) => p.errorRecall),
    precision: avg((p) => p.precision),
    postAccuracy: avg((p) => p.postAccuracy) ?? 0,
    hpec: avg((p) => p.hpec),
    macroErrorRecall: avg((p) => p.macroErrorRecall),
  };
}
