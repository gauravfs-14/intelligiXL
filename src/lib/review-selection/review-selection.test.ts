import { describe, expect, it } from "vitest";
import {
  allocateQuotas,
  annotationQuality,
  auedc,
  cohensKappa,
  computeSignals,
  curvePoint,
  errorDetectionAuroc,
  dot,
  generalizedJsd,
  jsd,
  l2normalize,
  normalizedAuedc,
  normalizedEntropy,
  pairedBootstrap,
  selectForReview,
  simulateReview,
  STRATEGIES,
  type ReviewItem,
  type SelectionInput,
} from "./index";

const item = (id: number, probs: number[], peers: number[][] = [], predicted?: number, embedding?: number[]): ReviewItem => ({
  id: String(id),
  rowIndex: id,
  predicted: predicted ?? probs.indexOf(Math.max(...probs)),
  probs,
  peers: peers.map((p, k) => ({ model: `m${k}`, probs: p })),
  embedding: embedding ? l2normalize(embedding) : undefined,
});

describe("divergences", () => {
  it("JSD is 0 for identical and 1 for disjoint distributions", () => {
    expect(jsd([0.3, 0.7], [0.3, 0.7])).toBeCloseTo(0, 12);
    expect(jsd([1, 0], [0, 1])).toBeCloseTo(1, 12);
  });

  it("matches a hand computation", () => {
    // P = [0.51, 0.46, 0.03], Q = [0.10, 0.84, 0.06] from the paper sketch.
    const p = [0.51, 0.46, 0.03];
    const q = [0.1, 0.84, 0.06];
    const m = p.map((v, i) => (v + q[i]) / 2);
    const kl = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * Math.log2(v / b[i]), 0);
    expect(jsd(p, q)).toBeCloseTo(0.5 * kl(p, m) + 0.5 * kl(q, m), 12);
  });

  it("generalized JSD equals JSD for two models and stays in [0, 1]", () => {
    const p = [0.2, 0.5, 0.3];
    const q = [0.6, 0.1, 0.3];
    expect(generalizedJsd([p, q])).toBeCloseTo(jsd(p, q), 12);
    const three = generalizedJsd([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(three).toBeCloseTo(1, 12);
  });

  it("normalized entropy is 1 for uniform, 0 for one-hot", () => {
    expect(normalizedEntropy([0.25, 0.25, 0.25, 0.25])).toBeCloseTo(1, 12);
    expect(normalizedEntropy([1, 0, 0])).toBe(0);
  });
});

describe("signals", () => {
  it("committee risk reduces to least confidence without peers", () => {
    const s = computeSignals(item(0, [0.6, 0.3, 0.1]));
    expect(s.committeeRisk).toBeCloseTo(s.leastConfidence, 12);
    expect(s.leastConfidence).toBeCloseTo(0.4, 12);
    expect(s.margin).toBeCloseTo(0.7, 12);
    expect(s.labelDissent).toBe(0);
    expect(s.jsd).toBe(0);
  });

  it("committee risk is 1 − mean probability of the assigned label", () => {
    const s = computeSignals(item(0, [0.51, 0.46, 0.03], [[0.1, 0.84, 0.06]]));
    expect(s.committeeRisk).toBeCloseTo(1 - (0.51 + 0.1) / 2, 12);
    expect(s.labelDissent).toBe(1);
  });

  it("IntelligiXL confidence ranks the same as least confidence for a fixed K", () => {
    const xs = [
      [0.9, 0.05, 0.05],
      [0.4, 0.35, 0.25],
      [0.6, 0.2, 0.2],
    ].map((p, i) => computeSignals(item(i, p)));
    const byLc = xs.map((s, i) => [s.leastConfidence, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    const byConc = xs.map((s, i) => [1 - s.concentration, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    expect(byConc).toEqual(byLc);
  });

  it("uses the reported label, not the argmax, for Rating columns", () => {
    // Expected score lands on level 1 even though level 0 is the mode.
    const s = computeSignals(item(0, [0.45, 0.1, 0.45], [], 1));
    expect(s.leastConfidence).toBeCloseTo(0.9, 12);
  });
});

describe("quota allocation", () => {
  it("sums to the budget, respects capacity and gives every class a floor", () => {
    const classOf = [0, 0, 0, 0, 0, 0, 1, 1, 2];
    const risk = [0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.1, 0.1, 0.05];
    const q = allocateQuotas(classOf, risk, 5, 1);
    expect([...q.values()].reduce((a, b) => a + b, 0)).toBe(5);
    expect(q.get(1)).toBeGreaterThanOrEqual(1);
    expect(q.get(2)).toBe(1);
    expect(q.get(0)).toBe(3);
  });

  it("gives floors to the riskiest classes first when the budget is small", () => {
    const q = allocateQuotas([0, 1, 2, 3], [0.1, 0.9, 0.5, 0.2], 2, 1);
    expect(q.get(1)).toBe(1);
    expect(q.get(2)).toBe(1);
    expect(q.get(0)).toBe(0);
  });

  it("never exceeds a class's size", () => {
    const q = allocateQuotas([0, 1, 1, 1, 1], [1, 0, 0, 0, 0], 4, 1);
    expect(q.get(0)).toBe(1);
    expect(q.get(1)).toBe(3);
  });
});

function syntheticInput(n: number, seed = 1): { input: SelectionInput; gold: number[] } {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const items: ReviewItem[] = [];
  const gold: number[] = [];
  for (let i = 0; i < n; i++) {
    const g = Math.floor(rand() * 3);
    const hard = rand() < 0.3;
    const peak = hard ? 0.4 + rand() * 0.2 : 0.8 + rand() * 0.19;
    const predicted = hard && rand() < 0.6 ? (g + 1) % 3 : g;
    const probs = [0, 0, 0].map((_, c) => (c === predicted ? peak : (1 - peak) / 2));
    const peer = [0, 0, 0].map((_, c) => (c === g ? 0.7 : 0.15));
    items.push(item(i, probs, [peer], predicted, [g + rand() * 0.3, rand(), rand()]));
    gold.push(g);
  }
  return { input: { labels: ["a", "b", "c"], items }, gold };
}

describe("selection", () => {
  const { input, gold } = syntheticInput(300);

  it("every strategy returns exactly B unique records", () => {
    for (const def of STRATEGIES) {
      const out = selectForReview(def.id, input, { budget: 30, seed: 3 });
      expect(out.items).toHaveLength(30);
      expect(new Set(out.items.map((i) => i.id)).size).toBe(30);
      expect(out.items.map((i) => i.rank)).toEqual(Array.from({ length: 30 }, (_, k) => k + 1));
    }
  });

  it("deterministic strategies are deterministic; random depends on the seed", () => {
    const a = selectForReview("cars", input, { budget: 40 }).items.map((i) => i.id);
    const b = selectForReview("cars", input, { budget: 40 }).items.map((i) => i.id);
    expect(a).toEqual(b);
    const r1 = selectForReview("random", input, { budget: 40, seed: 1 }).items.map((i) => i.id);
    const r2 = selectForReview("random", input, { budget: 40, seed: 2 }).items.map((i) => i.id);
    expect(r1).not.toEqual(r2);
  });

  it("nested strategies really are nested", () => {
    for (const def of STRATEGIES.filter((d) => d.nested)) {
      const small = selectForReview(def.id, input, { budget: 10, seed: 5 }).items.map((i) => i.id);
      const big = selectForReview(def.id, input, { budget: 50, seed: 5 }).items.map((i) => i.id);
      expect(big.slice(0, 10)).toEqual(small);
    }
  });

  it("CARS without diversity or quotas is committee-risk ranking", () => {
    const plain = selectForReview("cars", input, { budget: 25, params: { diversity: false, quotas: false } }).items.map((i) => i.id);
    const committee = selectForReview("committee-risk", input, { budget: 25 }).items.map((i) => i.id);
    expect(plain).toEqual(committee);
  });

  it("CARS lazy greedy matches naive greedy", () => {
    const B = 30;
    const out = selectForReview("cars", input, { budget: B, params: { quotas: false, gammaMax: 2, adaptive: false } });
    // Naive: recompute every candidate's score each step.
    const sig = input.items.map(computeSignals);
    const risk = sig.map((s) => s.committeeRisk);
    const emb = input.items.map((i) => i.embedding!);
    const scale = out.params.distanceScale as number;
    const chosen: number[] = [];
    const dist = (a: number, b: number) => Math.min(1, Math.max(0, (1 - dot(emb[a], emb[b])) / 2));
    for (let step = 0; step < B; step++) {
      let best = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < input.items.length; i++) {
        if (chosen.includes(i)) continue;
        const d = chosen.length ? Math.min(...chosen.map((j) => dist(i, j))) : Infinity;
        const sc = risk[i] + 2 * Math.min(1, d === Infinity ? 1 : d / scale);
        if (sc > bestScore + 1e-12) {
          bestScore = sc;
          best = i;
        }
      }
      chosen.push(best);
    }
    expect(out.items.map((i) => Number(i.id)).sort((a, b) => a - b)).toEqual(chosen.sort((a, b) => a - b));
  });

  it("class quotas cover every predicted class when the budget allows", () => {
    const out = selectForReview("cars", input, { budget: 9 });
    const classes = new Set(out.items.map((i) => input.items[Number(i.id)].predicted));
    expect(classes.size).toBe(3);
  });

  it("uncertainty beats random on synthetic data with informative confidence", () => {
    const sim = simulateReview(input, gold, {
      strategies: [{ id: "random" }, { id: "least-confidence" }, { id: "cars" }],
      budgets: [0.1, 0.2, 0.3],
      seeds: 3,
      resamples: 200,
      baseline: "random",
    });
    const byKey = Object.fromEntries(sim.strategies.map((s) => [s.key, s]));
    expect(byKey["least-confidence"].auedc!).toBeGreaterThan(byKey.random.auedc!);
    expect(byKey["least-confidence"].curve[1].vsBaseline!.p).toBeLessThan(0.05);
  });
});

describe("metrics", () => {
  it("curve point arithmetic", () => {
    const isError = [true, false, true, false, false, true, false, false, false, false];
    const pt = curvePoint(isError, [0, 1, 2]);
    expect(pt.errorsFound).toBe(2);
    expect(pt.errorRecall).toBeCloseTo(2 / 3, 12);
    expect(pt.precision).toBeCloseTo(2 / 3, 12);
    expect(pt.postAccuracy).toBeCloseTo(0.9, 12);
    expect(pt.hpec).toBeCloseTo(1.5, 12);
  });

  it("AUEDC of a random selector is b/2 over [0, b]; normalized AUEDC maps random to 0 and oracle to 1", () => {
    const budgets = [0.1, 0.2, 0.3, 0.4, 0.5];
    expect(auedc(budgets.map((b) => ({ budget: b, errorRecall: b })))).toBeCloseTo(0.25, 12);
    const eps = 0.2;
    const rand = auedc(budgets.map((b) => ({ budget: b, errorRecall: b })));
    const oracle = auedc(budgets.map((b) => ({ budget: b, errorRecall: Math.min(1, b / eps) })));
    expect(normalizedAuedc(rand, budgets, eps)).toBeCloseTo(0, 12);
    expect(normalizedAuedc(oracle, budgets, eps)).toBeCloseTo(1, 12);
  });

  it("AUROC: perfect, inverted and tied scores", () => {
    const e = [true, true, false, false];
    expect(errorDetectionAuroc([0.9, 0.8, 0.2, 0.1], e)).toBe(1);
    expect(errorDetectionAuroc([0.1, 0.2, 0.8, 0.9], e)).toBe(0);
    expect(errorDetectionAuroc([0.5, 0.5, 0.5, 0.5], e)).toBe(0.5);
  });

  it("annotation quality: accuracy, Brier, ECE and macro-F1", () => {
    const q = annotationQuality(["x", "y"], [0, 1, 0, 1], [0, 1, 1, 1], [
      [0.9, 0.1],
      [0.2, 0.8],
      [0.4, 0.6],
      [0.3, 0.7],
    ]);
    expect(q.accuracy).toBe(0.75);
    expect(q.brier).toBeCloseTo((0.02 + 0.08 + 0.72 + 0.18) / 4, 12);
    expect(q.confusion).toEqual([
      [1, 1],
      [0, 2],
    ]);
    // x: P=1, R=.5 → F1 2/3. y: P=2/3, R=1 → F1 .8.
    expect(q.macroF1).toBeCloseTo((2 / 3 + 0.8) / 2, 12);
    expect(q.ece).toBeGreaterThanOrEqual(0);
  });

  it("Cohen's kappa", () => {
    expect(cohensKappa([0, 1, 0, 1], [0, 1, 0, 1], 2)).toBe(1);
    expect(cohensKappa([0, 0, 1, 1], [0, 1, 0, 1], 2)).toBeCloseTo(0, 12);
  });

  it("paired bootstrap finds no difference between a statistic and itself", () => {
    const stat = (idx: Int32Array) => idx.reduce((s, i) => s + (i % 2), 0) / idx.length;
    const cmp = pairedBootstrap(200, stat, stat, { resamples: 200 })!;
    expect(cmp.delta).toBe(0);
    expect(cmp.p).toBe(1);
  });
});
