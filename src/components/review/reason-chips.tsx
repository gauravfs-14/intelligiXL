"use client";

import { AlertTriangle, Dices, GitCompare, Layers, Scale, Shapes, Sparkles, Split, Waves } from "lucide-react";
import type { Reason } from "@/lib/review-selection/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const pct = (v?: number) => (v === undefined ? "" : `${Math.round(v * 100)}%`);

export function reasonText(r: Reason): string {
  switch (r.code) {
    case "label-disagreement":
      return r.detail ? `Disagrees: ${r.detail}` : "Another model picks a different label";
    case "distribution-disagreement":
      return `Models spread probability differently (JSD ${r.value?.toFixed(2)})`;
    case "committee-doubt":
      return `Models pooled: ${pct(r.value)} likely wrong`;
    case "low-margin":
      return `Close call (top-two gap ${pct(r.value)})`;
    case "low-confidence":
      return `Low probability on its label (${pct(r.value)})`;
    case "high-entropy":
      return "Probability spread across many labels";
    case "diverse":
      return "Unlike records already queued";
    case "class-coverage":
      return r.detail ? `Covers “${r.detail}”` : "Covers an under-reviewed label";
    case "random":
      return "Random sample";
  }
}

const ICON = {
  "label-disagreement": GitCompare,
  "distribution-disagreement": Split,
  "committee-doubt": AlertTriangle,
  "low-margin": Scale,
  "low-confidence": Waves,
  "high-entropy": Sparkles,
  diverse: Shapes,
  "class-coverage": Layers,
  random: Dices,
} as const;

export function ReasonChips({ reasons, max = 3, className }: { reasons: Reason[]; max?: number; className?: string }) {
  const shown = reasons.slice(0, max);
  const more = reasons.length - shown.length;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {shown.map((r) => {
        const Icon = ICON[r.code];
        const strong = r.code === "label-disagreement" || r.code === "committee-doubt";
        return (
          <Badge key={r.code} tone={strong ? "warning" : "muted"} className="max-w-full" title={reasonText(r)}>
            <Icon className="h-3 w-3 shrink-0" />
            <span className="truncate">{reasonText(r)}</span>
          </Badge>
        );
      })}
      {more > 0 && <Badge tone="muted">+{more}</Badge>}
    </div>
  );
}

export function PriorityBadge({ priority }: { priority: "high" | "medium" | "low" }) {
  return (
    <Badge tone={priority === "high" ? "danger" : priority === "medium" ? "warning" : "muted"} className="capitalize">
      {priority}
    </Badge>
  );
}
