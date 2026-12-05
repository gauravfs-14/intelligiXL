import { cosineDistance, mean, rng, shuffle } from "./math";
import { computeSignals, describeSignals, priorityOf } from "./signals";
import type { ItemSignals, Reason, SelectedItem, SelectionInput, SelectionResult } from "./types";

export type StrategyId =
  | "random"
  | "least-confidence"
  | "margin"
  | "entropy"
  | "confidence"
  | "label-disagreement"
  | "jsd"
  | "committee-risk"
  | "kcenter"
  | "entropy-kcenter"
  | "cars"
  | "cars-s"
  | "cars-no-diversity"
  | "cars-no-quota"
  | "cars-fixed-gamma"
  | "cars-blend";

export type StrategyFamily = "baseline" | "proposed" | "ablation";

export interface CarsParams {
  /** committee: 1 − p̄(ŷ). primary: 1 − p(ŷ). blend: λ·(1 − p(ŷ)) + (1 − λ)·JSD. */
  risk: "committee" | "primary" | "blend";
  lambda: number;
  diversity: boolean;
  /** Diversity bonus at a 100% budget. */
  gammaMax: number;
  /** γ(B) = γ_max · B/N when true, γ_max otherwise. */
  adaptive: boolean;
  quotas: boolean;
  /** Minimum reviews per predicted class, when the budget allows it. */
  minPerClass: number;
}

export const DEFAULT_CARS_PARAMS: CarsParams = {
  risk: "committee",
  lambda: 0.5,
  diversity: true,
  gammaMax: 1,
  adaptive: true,
  quotas: true,
  minPerClass: 1,
};

export interface StrategyParams extends Partial<CarsParams> {
  /** entropy-kcenter: candidate pool size as a multiple of the budget. */
  poolFactor?: number;
}

export interface StrategyDefinition {
  id: StrategyId;
  name: string;
  /** One line for pickers and legends. */
  description: string;
  family: StrategyFamily;
  requires: { peers?: boolean; embeddings?: boolean };
  /** Output depends on the seed. */
  stochastic: boolean;
  /** The selection at budget B is a prefix of the selection at any larger
   * budget, so one ranking serves every budget. */
  nested: boolean;
  /** A per-item risk score, for budget-free error-detection metrics (AUROC).
   * Absent for strategies whose order isn't a function of one score. */
  score?: (s: ItemSignals) => number;
  /** Strategy-specific defaults, merged under caller params. */
  defaults?: StrategyParams;
}

export const STRATEGIES: StrategyDefinition[] = [
  {
    id: "random",
    name: "Random",
    description: "Uniform sample of the records. The floor every method must beat.",
    family: "baseline",
    requires: {},
    stochastic: true,
    nested: true,
  },
  {
    id: "least-confidence",
    name: "Least confidence",
    description: "Lowest probability on the assigned label, 1 − p(ŷ).",
    family: "baseline",
    requires: {},
    stochastic: false,
    nested: true,
    score: (s) => s.leastConfidence,
  },
  {
    id: "margin",
    name: "Smallest margin",
    description: "Top two labels closest together, 1 − (p₁ − p₂).",
    family: "baseline",
    requires: {},
    stochastic: false,
    nested: true,
    score: (s) => s.margin,
  },
  {
    id: "entropy",
    name: "Highest entropy",
    description: "Most spread-out distribution, H(p) / log K.",
    family: "baseline",
    requires: {},
    stochastic: false,
    nested: true,
    score: (s) => s.entropy,
  },
  {
    id: "confidence",
    name: "IntelligiXL confidence",
    description: "Lowest (K·p_max − 1)/(K − 1). Same order as least confidence within one column.",
    family: "baseline",
    requires: {},
    stochastic: false,
    nested: true,
    score: (s) => 1 - s.concentration,
  },
  {
    id: "label-disagreement",
    name: "Label disagreement",
    description: "Records where another model picks a different label. Ties broken by least confidence.",
    family: "baseline",
    requires: { peers: true },
    stochastic: false,
    nested: true,
    score: (s) => s.labelDissent + 1e-3 * s.leastConfidence,
  },
  {
    id: "jsd",
    name: "Jensen–Shannon disagreement",
    description: "How differently the models distribute probability, normalized JSD.",
    family: "baseline",
    requires: { peers: true },
    stochastic: false,
    nested: true,
    score: (s) => s.jsd,
  },
  {
    id: "committee-risk",
    name: "Committee risk",
    description: "1 − p̄(ŷ): pooled probability, across models, that the label is wrong. CARS without diversity or quotas.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: true,
    score: (s) => s.committeeRisk,
  },
  {
    id: "kcenter",
    name: "Diversity only",
    description: "Greedy k-center over sentence embeddings. Ignores the model's uncertainty.",
    family: "baseline",
    requires: { embeddings: true },
    stochastic: true,
    nested: true,
  },
  {
    id: "entropy-kcenter",
    name: "Uncertainty + diversity",
    description: "Standard hybrid: take the 3B most uncertain, then k-center within them.",
    family: "baseline",
    requires: { embeddings: true },
    stochastic: false,
    nested: false,
    defaults: { poolFactor: 3 },
  },
  {
    id: "cars",
    name: "CARS",
    description: "Consensus-aware review selection: committee risk, budget-adaptive diversity, risk-proportional class quotas.",
    family: "proposed",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => s.committeeRisk,
    defaults: {},
  },
  {
    id: "cars-s",
    name: "CARS-S",
    description: "Single-model CARS: the primary model's own risk, no peers.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => s.leastConfidence,
    defaults: { risk: "primary" },
  },
  {
    id: "cars-no-diversity",
    name: "CARS − diversity",
    description: "CARS without the diversity bonus.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => s.committeeRisk,
    defaults: { diversity: false },
  },
  {
    id: "cars-no-quota",
    name: "CARS − class quotas",
    description: "CARS without class-aware allocation.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => s.committeeRisk,
    defaults: { quotas: false },
  },
  {
    id: "cars-fixed-gamma",
    name: "CARS − budget adaptation",
    description: "CARS with a constant diversity weight instead of γ(B) = γ_max·B/N.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => s.committeeRisk,
    defaults: { adaptive: false, gammaMax: 0.25 },
  },
  {
    id: "cars-blend",
    name: "CARS (λ-blend risk)",
    description: "CARS with risk λ·(1 − p(ŷ)) + (1 − λ)·JSD, the weighted form, for comparison.",
    family: "ablation",
    requires: {},
    stochastic: false,
    nested: false,
    score: (s) => 0.5 * s.leastConfidence + 0.5 * s.jsd,
    defaults: { risk: "blend" },
  },
];

const BY_ID = new Map(STRATEGIES.map((s) => [s.id, s]));

export function getStrategy(id: string): StrategyDefinition {
  const s = BY_ID.get(id as StrategyId);
  if (!s) throw new Error(`Unknown review strategy "${id}".`);
  return s;
}

export function isStrategyId(id: string): id is StrategyId {
  return BY_ID.has(id as StrategyId);
}

/** Why a strategy can't run on this input, or null when it can. A strategy
 * that needs peers still runs without them, it just degrades to its
 * single-model form, so only missing embeddings are fatal. */
export function strategyUnavailableReason(def: StrategyDefinition, input: SelectionInput): string | null {
  if (def.requires.embeddings && !input.items.every((i) => i.embedding)) {
    return "Needs sentence embeddings for these rows. Compute them first.";
  }
  if (def.requires.peers && !input.items.some((i) => i.peers.length > 0)) {
    return "Needs at least one comparison model run on this column.";
  }
  return null;
}

export interface SelectOptions {
  budget: number;
  seed?: number;
  params?: StrategyParams;
}

/** Runs one strategy. Returns up to `budget` records in review order. */
export function selectForReview(strategyId: StrategyId, input: SelectionInput, options: SelectOptions): SelectionResult {
  const def = getStrategy(strategyId);
  const n = input.items.length;
  const budget = Math.max(0, Math.min(n, Math.floor(options.budget)));
  const seed = options.seed ?? 0;
  const signals = input.items.map(computeSignals);
  const params: StrategyParams = { ...def.defaults, ...options.params };

  let picked: Pick[];
  let used: Record<string, unknown> = {};
  switch (def.id) {
    case "random":
      picked = shuffle(range(n), rng(seed)).slice(0, budget).map((i) => ({ index: i, score: 0 }));
      used = { seed };
      break;
    case "kcenter": {
      const start = Math.floor(rng(seed)() * n);
      picked = kCenter(input, range(n), budget, start);
      used = { seed, start: input.items[start]?.rowIndex };
      break;
    }
    case "entropy-kcenter": {
      const poolFactor = params.poolFactor ?? 3;
      const pool = rankBy(signals, (s) => s.entropy).slice(0, Math.min(n, Math.ceil(poolFactor * budget)));
      picked = kCenter(input, pool, budget, pool[0]);
      used = { poolFactor, poolSize: pool.length };
      break;
    }
    default:
      if (def.id.startsWith("cars")) {
        const cars = { ...DEFAULT_CARS_PARAMS, ...params } as CarsParams;
        const out = runCars(input, signals, budget, cars);
        picked = out.picks;
        used = out.params;
      } else {
        const score = def.score!;
        picked = rankBy(signals, score)
          .slice(0, budget)
          .map((i) => ({ index: i, score: score(signals[i]) }));
      }
  }

  const items: SelectedItem[] = picked.map((p, rank) => {
    const item = input.items[p.index];
    const s = signals[p.index];
    const reasons: Reason[] = [...(p.reasons ?? []), ...describeSignals(item, s, input.labels)];
    if (def.id === "random") reasons.unshift({ code: "random" });
    return {
      id: item.id,
      rowIndex: item.rowIndex,
      rank: rank + 1,
      score: p.score,
      risk: s.committeeRisk,
      priority: priorityOf(s.committeeRisk),
      reasons: dedupeReasons(reasons),
      signals: s,
    };
  });

  return { strategy: def.id, budget, items, params: used };
}

// --- Internals ----------------------------------------------------------------

interface Pick {
  index: number;
  score: number;
  reasons?: Reason[];
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** Indices sorted by a score, descending. Ties go to the lower confidence
 * and then the earlier row, so every ranking is fully deterministic. */
function rankBy(signals: ItemSignals[], score: (s: ItemSignals) => number): number[] {
  return range(signals.length).sort((a, b) => {
    const d = score(signals[b]) - score(signals[a]);
    if (d !== 0) return d;
    const c = signals[b].leastConfidence - signals[a].leastConfidence;
    return c !== 0 ? c : a - b;
  });
}

function dedupeReasons(reasons: Reason[]): Reason[] {
  const seen = new Set<string>();
  return reasons.filter((r) => (seen.has(r.code) ? false : (seen.add(r.code), true)));
}

/** Greedy k-center (farthest-first traversal) over `pool`, starting at
 * `start`. O(B·|pool|·d). */
function kCenter(input: SelectionInput, pool: number[], budget: number, start: number): Pick[] {
  if (!budget || !pool.length) return [];
  const emb = (i: number) => {
    const e = input.items[i].embedding;
    if (!e) throw new Error("This strategy needs embeddings for every record.");
    return e;
  };
  const minDist = new Float64Array(pool.length).fill(Infinity);
  const taken = new Uint8Array(pool.length);
  const picks: Pick[] = [];
  let next = Math.max(0, pool.indexOf(start));
  let nextDist = 1;
  while (picks.length < Math.min(budget, pool.length)) {
    taken[next] = 1;
    picks.push({ index: pool[next], score: nextDist, reasons: picks.length ? [{ code: "diverse", value: nextDist }] : [] });
    const e = emb(pool[next]);
    let best = -1;
    let bestDist = -1;
    for (let j = 0; j < pool.length; j++) {
      if (taken[j]) continue;
      const d = cosineDistance(e, emb(pool[j]));
      if (d < minDist[j]) minDist[j] = d;
      if (minDist[j] > bestDist) {
        bestDist = minDist[j];
        best = j;
      }
    }
    if (best < 0) break;
    next = best;
    nextDist = bestDist;
  }
  return picks;
}

/** Typical distance between two records, from a fixed-seed sample of pairs.
 * The diversity bonus is a distance divided by this, so γ means the same
 * thing whatever encoder or dataset produced the embeddings. */
function distanceScale(input: SelectionInput): number {
  const n = input.items.length;
  if (n < 2) return 1;
  const random = rng(1234);
  const samples: number[] = [];
  for (let t = 0; t < Math.min(2000, n * 4); t++) {
    const a = Math.floor(random() * n);
    const b = Math.floor(random() * n);
    if (a === b) continue;
    samples.push(cosineDistance(input.items[a].embedding!, input.items[b].embedding!));
  }
  return mean(samples) || 1;
}

/** Splits the budget across predicted classes in proportion to each class's
 * total risk (its expected number of errors), after first giving every class
 * `minPerClass` reviews when the budget covers that. Largest-remainder
 * rounding; never assigns a class more reviews than it has records. The
 * result sums to exactly min(budget, N). */
export function allocateQuotas(classOf: number[], risk: number[], budget: number, minPerClass: number): Map<number, number> {
  const count = new Map<number, number>();
  const mass = new Map<number, number>();
  classOf.forEach((c, i) => {
    count.set(c, (count.get(c) ?? 0) + 1);
    mass.set(c, (mass.get(c) ?? 0) + risk[i]);
  });
  const classes = [...count.keys()].sort((a, b) => (mass.get(b)! - mass.get(a)!) || a - b);
  const total = Math.min(budget, classOf.length);
  const quota = new Map<number, number>(classes.map((c) => [c, 0]));

  // Floors, riskiest classes first, while the budget lasts.
  let left = total;
  for (const c of classes) {
    const f = Math.min(minPerClass, count.get(c)!, left);
    quota.set(c, f);
    left -= f;
  }

  // Water-fill the rest proportionally to mass, respecting capacity.
  let active = classes.filter((c) => quota.get(c)! < count.get(c)!);
  const share = new Map<number, number>();
  let toAssign = left;
  while (toAssign > 1e-9 && active.length) {
    const m = active.reduce((a, c) => a + mass.get(c)!, 0);
    const weight = (c: number) => (m > 0 ? mass.get(c)! / m : 1 / active.length);
    let overflow = false;
    for (const c of active) {
      const cap = count.get(c)! - quota.get(c)! - (share.get(c) ?? 0);
      const want = toAssign * weight(c);
      if (want >= cap) {
        share.set(c, (share.get(c) ?? 0) + cap);
        overflow = true;
      }
    }
    if (!overflow) {
      for (const c of active) share.set(c, (share.get(c) ?? 0) + toAssign * weight(c));
      break;
    }
    toAssign = left - [...share.values()].reduce((a, b) => a + b, 0);
    active = active.filter((c) => count.get(c)! - quota.get(c)! - (share.get(c) ?? 0) > 1e-9);
  }

  // Integer rounding by largest remainder.
  let assigned = 0;
  const remainders: { c: number; r: number }[] = [];
  for (const c of classes) {
    const s = share.get(c) ?? 0;
    const whole = Math.floor(s + 1e-9);
    quota.set(c, quota.get(c)! + whole);
    assigned += quota.get(c)!;
    remainders.push({ c, r: s - whole });
  }
  remainders.sort((a, b) => b.r - a.r || (mass.get(b.c)! - mass.get(a.c)!));
  for (const { c } of remainders) {
    if (assigned >= total) break;
    if (quota.get(c)! < count.get(c)!) {
      quota.set(c, quota.get(c)! + 1);
      assigned += 1;
    }
  }
  // Rounding can leave a slot when every remainder class is full.
  for (const c of classes) {
    while (assigned < total && quota.get(c)! < count.get(c)!) {
      quota.set(c, quota.get(c)! + 1);
      assigned += 1;
    }
  }
  return quota;
}

/** CARS. Lazy greedy on score_i = E_i + γ(B)·min(1, d(i, S)/δ̄): distances to
 * the selected set only shrink as S grows, so a stale bound is always an
 * upper bound and the first record whose refreshed bound still leads is the
 * exact greedy choice. Quotas are hard: a class that has used its share is
 * skipped. */
function runCars(input: SelectionInput, signals: ItemSignals[], budget: number, p: CarsParams): { picks: Pick[]; params: Record<string, unknown> } {
  const n = input.items.length;
  const hasPeers = input.items.some((i) => i.peers.length > 0);
  const risk = signals.map((s) =>
    p.risk === "primary" ? s.leastConfidence : p.risk === "blend" ? p.lambda * s.leastConfidence + (1 - p.lambda) * s.jsd : s.committeeRisk,
  );
  const hasEmbeddings = n > 0 && input.items.every((i) => i.embedding);
  const gamma = p.diversity && hasEmbeddings ? p.gammaMax * (p.adaptive ? budget / Math.max(1, n) : 1) : 0;
  const scale = gamma > 0 ? distanceScale(input) : 1;
  const classOf = input.items.map((i) => i.predicted);
  const quotas = p.quotas ? allocateQuotas(classOf, risk, budget, p.minPerClass) : null;
  const used = new Map<number, number>();

  // Pure-risk top-B, to explain picks that only diversity or quotas justified.
  const riskOrder = range(n).sort((a, b) => risk[b] - risk[a] || signals[b].leastConfidence - signals[a].leastConfidence || a - b);
  const riskTop = new Set(riskOrder.slice(0, budget));

  const selected: number[] = [];
  const delta = new Float64Array(n).fill(Infinity);
  const checked = new Int32Array(n);
  const bonus = (i: number) => (gamma > 0 ? gamma * Math.min(1, delta[i] === Infinity ? 1 : delta[i] / scale) : 0);

  // Max-heap on the (possibly stale) upper bound.
  const heap = new MaxHeap<number>();
  for (const i of riskOrder) heap.push(i, risk[i] + bonus(i));

  const picks: Pick[] = [];
  while (picks.length < budget && heap.size) {
    const i = heap.pop()!;
    const c = classOf[i];
    if (quotas && (used.get(c) ?? 0) >= (quotas.get(c) ?? 0)) continue;
    if (gamma > 0 && checked[i] < selected.length) {
      const e = input.items[i].embedding!;
      for (let k = checked[i]; k < selected.length; k++) {
        const d = cosineDistance(e, input.items[selected[k]].embedding!);
        if (d < delta[i]) delta[i] = d;
      }
      checked[i] = selected.length;
      const refreshed = risk[i] + bonus(i);
      if (heap.size && refreshed < heap.peekPriority()) {
        heap.push(i, refreshed);
        continue;
      }
    }
    const b = bonus(i);
    const reasons: Reason[] = [];
    if (!riskTop.has(i)) {
      if (quotas && (!gamma || b < gamma * 0.5)) reasons.push({ code: "class-coverage", detail: input.labels[c] });
      else if (gamma > 0) reasons.push({ code: "diverse", value: b / gamma });
    }
    picks.push({ index: i, score: risk[i] + b, reasons });
    selected.push(i);
    used.set(c, (used.get(c) ?? 0) + 1);
  }

  return {
    picks,
    params: {
      ...p,
      risk: p.risk === "committee" && !hasPeers ? "committee (single model: equals least confidence)" : p.risk,
      gamma,
      diversity: p.diversity ? (hasEmbeddings ? true : "off (no embeddings)") : false,
      distanceScale: gamma > 0 ? scale : undefined,
      quotas: quotas ? Object.fromEntries([...quotas].filter(([, q]) => q > 0).map(([c, q]) => [input.labels[c], q])) : false,
    },
  };
}

class MaxHeap<T> {
  private items: { value: T; priority: number }[] = [];
  get size() {
    return this.items.length;
  }
  peekPriority(): number {
    return this.items[0]?.priority ?? -Infinity;
  }
  push(value: T, priority: number) {
    const a = this.items;
    a.push({ value, priority });
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent].priority >= a[i].priority) break;
      [a[parent], a[i]] = [a[i], a[parent]];
      i = parent;
    }
  }
  pop(): T | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0].value;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].priority > a[m].priority) m = l;
        if (r < a.length && a[r].priority > a[m].priority) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}
