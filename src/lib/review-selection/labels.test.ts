import { describe, expect, it } from "vitest";
import { alignProbabilities, resolveReference, versionLabels } from "./labels";
import { stratifiedSample } from "@/lib/huggingface/hub";
import { BENCHMARK_PRESETS, humanizeIntent } from "@/lib/huggingface/presets";

describe("reference labels", () => {
  it("resolves exact, case-insensitive, mapped, binary and rating references", () => {
    const labels = ["positive", "negative"];
    expect(resolveReference("CATEGORICAL", labels, "negative", null)).toBe(1);
    expect(resolveReference("CATEGORICAL", labels, " Positive ", null)).toBe(0);
    expect(resolveReference("CATEGORICAL", labels, "1", { "1": "positive" })).toBe(0);
    expect(resolveReference("CATEGORICAL", labels, "meh", null)).toBe(-1);
    expect(resolveReference("CATEGORICAL", labels, "", null)).toBe(-1);
    expect(resolveReference("BINARY", ["yes", "no"], "true", null)).toBe(0);
    expect(resolveReference("RATING", ["low", "mid", "high"], "2", null)).toBe(2);
  });

  it("aligns choice and rating distributions to the version's labels", () => {
    expect(alignProbabilities("CATEGORICAL", ["a", "b"], { b: 0.7, a: 0.3 })).toEqual([0.3, 0.7]);
    expect(alignProbabilities("RATING", ["lo", "hi"], { "0": 0.2, "1": 0.8 })).toEqual([0.2, 0.8]);
    expect(alignProbabilities("CATEGORICAL", ["a"], null)).toBeNull();
    expect(versionLabels("BINARY", { yes: null, no: null })).toEqual(["yes", "no"]);
  });
});

describe("stratified sampling", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ i, label: i < 700 ? "a" : i < 950 ? "b" : "c" }));

  it("keeps class proportions and is seeded", () => {
    const s = stratifiedSample(rows, (r) => r.label, 100, 1);
    expect(s).toHaveLength(100);
    const count = (l: string) => s.filter((r) => r.label === l).length;
    expect([count("a"), count("b"), count("c")]).toEqual([70, 25, 5]);
    expect(stratifiedSample(rows, (r) => r.label, 100, 1).map((r) => r.i)).toEqual(s.map((r) => r.i));
    expect(stratifiedSample(rows, (r) => r.label, 100, 2).map((r) => r.i)).not.toEqual(s.map((r) => r.i));
  });
});

describe("benchmark presets", () => {
  it("map every source label onto an option", () => {
    for (const p of BENCHMARK_PRESETS) {
      const options = new Set(Object.keys(p.smartColumn.options));
      for (const target of Object.values(p.labelMap ?? {})) expect(options.has(target)).toBe(true);
      expect(options.has(p.referenceName)).toBe(false);
    }
    expect(humanizeIntent("reverted_card_payment?")).toBe("reverted card payment");
  });
});
