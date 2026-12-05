/** Numeric primitives for review selection. Pure and dependency-free so the
 * browser, the worker and the research CLI compute identical values. All
 * logs are base 2, so every divergence below is bounded by 1 bit per
 * doubling of support and normalizes cleanly into [0, 1]. */

const LOG2 = Math.log(2);

export function log2(x: number): number {
  return Math.log(x) / LOG2;
}

/** Clamps negatives and renormalizes. A distribution with no mass becomes
 * uniform, so a malformed provider response can't produce NaN downstream. */
export function normalize(p: ArrayLike<number>): number[] {
  const out = Array.from(p, (v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = out.reduce((a, b) => a + b, 0);
  if (sum <= 0) return out.map(() => 1 / out.length);
  return out.map((v) => v / sum);
}

/** Shannon entropy in bits. */
export function entropy(p: ArrayLike<number>): number {
  let h = 0;
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (v > 0) h -= v * log2(v);
  }
  return h;
}

/** Entropy divided by its maximum, log2 K, so it lies in [0, 1]. */
export function normalizedEntropy(p: ArrayLike<number>): number {
  if (p.length < 2) return 0;
  return clamp01(entropy(p) / log2(p.length));
}

/** KL(p ‖ q) in bits. Infinite when q has no mass where p does. */
export function kl(p: ArrayLike<number>, q: ArrayLike<number>): number {
  let d = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] <= 0) continue;
    if (q[i] <= 0) return Infinity;
    d += p[i] * log2(p[i] / q[i]);
  }
  return d;
}

/** Element-wise mean of equal-length distributions. */
export function mixture(ps: ArrayLike<number>[]): number[] {
  const k = ps[0].length;
  const m = new Array<number>(k).fill(0);
  for (const p of ps) for (let i = 0; i < k; i++) m[i] += p[i] / ps.length;
  return m;
}

/** Jensen–Shannon divergence of two distributions, in bits, so in [0, 1]. */
export function jsd(p: ArrayLike<number>, q: ArrayLike<number>): number {
  const m = mixture([p, q]);
  return clamp01(0.5 * kl(p, m) + 0.5 * kl(q, m));
}

/** Generalized (equal-weight) Jensen–Shannon divergence of M distributions:
 * H(mean) − mean(H). Equals `jsd` for M = 2. Its maximum is
 * log2 min(M, K), which is what we divide by, so the result is in [0, 1]
 * for any number of models and labels. */
export function generalizedJsd(ps: ArrayLike<number>[]): number {
  if (ps.length < 2) return 0;
  const k = ps[0].length;
  if (k < 2) return 0;
  const hMean = entropy(mixture(ps));
  const meanH = ps.reduce((a, p) => a + entropy(p), 0) / ps.length;
  return clamp01((hMean - meanH) / log2(Math.min(ps.length, k)));
}

export function argmax(p: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[best]) best = i;
  return best;
}

/** Largest and second-largest values. */
export function topTwo(p: ArrayLike<number>): [number, number] {
  let a = -Infinity;
  let b = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (v > a) {
      b = a;
      a = v;
    } else if (v > b) {
      b = v;
    }
  }
  return [a, p.length > 1 ? b : 0];
}

export function clamp01(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, x));
}

// --- Embedding geometry -----------------------------------------------------

export type Vector = Float32Array | number[];

export function l2normalize(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Cosine distance of unit vectors, rescaled from [0, 2] to [0, 1]. */
export function cosineDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return clamp01((1 - dot(a, b)) / 2);
}

// --- Seeded randomness ------------------------------------------------------

/** mulberry32: small, fast, and good enough for sampling. Seeded so every
 * random baseline and bootstrap in a study can be reproduced exactly. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], random: () => number): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

/** Linear-interpolated quantile of an unsorted sample. */
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
