import { argmax, clamp01, generalizedJsd, mixture, normalize, normalizedEntropy, topTwo } from "./math";
import type { ItemSignals, Reason, ReviewItem } from "./types";

export function computeSignals(item: ReviewItem): ItemSignals {
  const p = normalize(item.probs);
  const k = p.length;
  const [p1, p2] = topTwo(p);
  const peers = item.peers.map((peer) => normalize(peer.probs));
  const all = [p, ...peers];
  const committee = mixture(all);

  return {
    leastConfidence: clamp01(1 - p[item.predicted]),
    margin: clamp01(1 - (p1 - p2)),
    entropy: normalizedEntropy(p),
    concentration: k < 2 ? 1 : clamp01((k * p1 - 1) / (k - 1)),
    labelDissent: peers.length ? peers.filter((q) => argmax(q) !== item.predicted).length / peers.length : 0,
    jsd: generalizedJsd(all),
    committeeRisk: clamp01(1 - committee[item.predicted]),
  };
}

/** Committee risk is an estimate of P(annotation is wrong), so the
 * thresholds read directly: high = the models, pooled, think the label is
 * more likely wrong than right. */
export function priorityOf(risk: number): "high" | "medium" | "low" {
  if (risk >= 0.5) return "high";
  if (risk >= 0.25) return "medium";
  return "low";
}

/** Why a record is worth a human's time, strongest evidence first. These
 * describe the record, independent of which strategy picked it. */
export function describeSignals(item: ReviewItem, s: ItemSignals, labels: string[]): Reason[] {
  const reasons: Reason[] = [];
  const dissenters = item.peers
    .map((peer) => ({ model: peer.model, label: argmax(normalize(peer.probs)) }))
    .filter((d) => d.label !== item.predicted);
  if (dissenters.length) {
    reasons.push({
      code: "label-disagreement",
      value: s.labelDissent,
      detail: dissenters.map((d) => `${d.model}: ${labels[d.label]}`).join(", "),
    });
  } else if (s.jsd >= 0.15) {
    reasons.push({ code: "distribution-disagreement", value: s.jsd });
  }
  if (item.peers.length && s.committeeRisk >= 0.5) reasons.push({ code: "committee-doubt", value: s.committeeRisk });
  if (s.margin >= 0.8) reasons.push({ code: "low-margin", value: 1 - s.margin });
  if (s.leastConfidence >= 0.4) reasons.push({ code: "low-confidence", value: 1 - s.leastConfidence });
  if (s.entropy >= 0.6) reasons.push({ code: "high-entropy", value: s.entropy });
  return reasons;
}
