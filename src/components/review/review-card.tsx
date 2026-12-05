"use client";

import * as React from "react";
import { Check, Keyboard, Pencil, SkipForward, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProbabilityBreakdown } from "@/components/ui/confidence";
import { Panel, PanelBody } from "@/components/ui/panel";
import { ReviewValuePicker } from "@/components/review/review-value-picker";
import { PriorityBadge, ReasonChips } from "@/components/review/reason-chips";
import { formatPercent } from "@/lib/utils";
import type { ReviewPlanItem } from "@/lib/review-plans/types";
import type { DatasetRowDto, PredictionDto, SmartColumnVersionDto } from "@/types/workbench";

export type ReviewAction = "CONFIRMED" | "CORRECTED" | "SKIPPED" | "NOT_REVIEWED";

function optionsOf(version: SmartColumnVersionDto): string[] {
  return Array.isArray(version.labels) ? (version.labels as string[]) : Object.keys(version.labels as Record<string, unknown>);
}

/** Rating predictions key probabilities by level index; show level names. */
function displayProbabilities(version: SmartColumnVersionDto, prediction: PredictionDto): Record<string, number> | null {
  if (!prediction.probabilities) return null;
  if (!Array.isArray(version.labels)) return prediction.probabilities;
  const levels = version.labels as string[];
  return Object.fromEntries(Object.entries(prediction.probabilities).map(([k, v]) => [levels[Number(k)] ?? prediction.legend?.[k] ?? k, v]));
}

/** One record to review. Keyboard: C confirm, X correct, S skip, U undo,
 * 1–9 pick an option while correcting, Enter saves the correction. */
export function ReviewCard({
  version,
  prediction,
  row,
  planItem,
  position,
  onAct,
  pending,
  shortcuts = true,
}: {
  version: SmartColumnVersionDto;
  prediction: PredictionDto;
  row: DatasetRowDto;
  planItem?: ReviewPlanItem;
  position: { index: number; total: number };
  onAct: (status: ReviewAction, value?: string | null) => void;
  pending: boolean;
  shortcuts?: boolean;
}) {
  const [correcting, setCorrecting] = React.useState<string | null>(null);
  const status = prediction.review?.status ?? "NOT_REVIEWED";
  const reviewed = status === "CONFIRMED" || status === "CORRECTED";
  const options = optionsOf(version);
  const probs = displayProbabilities(version, prediction);

  React.useEffect(() => setCorrecting(null), [prediction.id]);

  React.useEffect(() => {
    if (!shortcuts) return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || pending) return;
      const k = e.key.toLowerCase();
      if (correcting !== null) {
        if (/^[1-9]$/.test(k) && options[Number(k) - 1]) {
          setCorrecting(options[Number(k) - 1]);
          e.preventDefault();
        } else if (k === "enter" && correcting) {
          onAct("CORRECTED", correcting);
          e.preventDefault();
        } else if (k === "escape") {
          setCorrecting(null);
        }
        return;
      }
      if (k === "c" && !reviewed) {
        onAct("CONFIRMED", prediction.predictedLabel);
        e.preventDefault();
      } else if (k === "x") {
        setCorrecting(prediction.review?.reviewedValue ?? prediction.predictedLabel ?? "");
        e.preventDefault();
      } else if (k === "s" && !reviewed) {
        onAct("SKIPPED");
        e.preventDefault();
      } else if (k === "u" && status !== "NOT_REVIEWED") {
        onAct("NOT_REVIEWED", null);
        e.preventDefault();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts, correcting, options, onAct, pending, prediction, reviewed, status]);

  return (
    <Panel>
      <PanelBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className="font-mono">
              {position.index + 1} / {position.total}
            </span>
            <span>· row {row.rowIndex + 1}</span>
            {planItem && <PriorityBadge priority={planItem.priority} />}
          </span>
          {status !== "NOT_REVIEWED" && (
            <Badge tone={status === "CORRECTED" ? "warning" : status === "CONFIRMED" ? "success" : "muted"}>{status.toLowerCase()}</Badge>
          )}
        </div>

        {planItem && planItem.reasons.length > 0 && <ReasonChips reasons={planItem.reasons} max={4} />}

        <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-muted/40 p-3 text-sm">
          {version.sourceColumns.map((col) => (
            <p key={col} className="mb-1 whitespace-pre-wrap break-words last:mb-0">
              <span className="font-semibold">{col}: </span>
              {String(row.data[col] ?? "—")}
            </p>
          ))}
        </div>

        {probs && <ProbabilityBreakdown probabilities={probs} predicted={prediction.predictedLabel ?? undefined} />}

        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <p>
            Model says <span className="font-semibold">{prediction.predictedLabel}</span>{" "}
            <span className="text-muted-foreground">({formatPercent(prediction.confidence ?? 0)} confidence)</span>
          </p>
          {status === "CORRECTED" && prediction.review?.reviewedValue && (
            <p className="text-xs text-muted-foreground">
              Corrected to <span className="font-semibold text-foreground">{prediction.review.reviewedValue}</span>
            </p>
          )}
        </div>

        {planItem && planItem.peerLabels.length > 0 && (
          <div className="flex flex-col gap-1 rounded-md border border-dashed border-border px-3 py-2 text-xs">
            {planItem.peerLabels.map((p) => (
              <p key={p.model} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{p.model}</span>
                <span className={p.label === prediction.predictedLabel ? "" : "font-semibold text-warning"}>
                  {p.label} <span className="font-mono text-muted-foreground">{formatPercent(p.probability)}</span>
                </span>
              </p>
            ))}
          </div>
        )}

        {correcting !== null ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{reviewed ? "Change to" : "Correct to"}</span>
            <ReviewValuePicker version={version} value={correcting || null} onChange={setCorrecting} />
            <div className="flex gap-2 pt-1">
              <Button size="sm" disabled={!correcting} onClick={() => onAct("CORRECTED", correcting)} loading={pending}>
                Save correction
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCorrecting(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {!reviewed && (
              <Button size="sm" onClick={() => onAct("CONFIRMED", prediction.predictedLabel)} loading={pending}>
                <Check className="h-3.5 w-3.5" /> Confirm
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setCorrecting(prediction.review?.reviewedValue ?? prediction.predictedLabel ?? "")}>
              <Pencil className="h-3.5 w-3.5" /> {reviewed ? "Edit" : "Correct"}
            </Button>
            {!reviewed && (
              <Button size="sm" variant="ghost" onClick={() => onAct("SKIPPED")}>
                <SkipForward className="h-3.5 w-3.5" /> Skip
              </Button>
            )}
            {status !== "NOT_REVIEWED" && (
              <Button size="sm" variant="ghost" onClick={() => onAct("NOT_REVIEWED", null)}>
                <Undo2 className="h-3.5 w-3.5" /> Undo
              </Button>
            )}
            {shortcuts && (
              <span className="ml-auto hidden items-center gap-1.5 font-mono text-[10px] text-muted-foreground sm:flex" title="Keyboard shortcuts">
                <Keyboard className="h-3 w-3" /> C confirm · X correct · S skip · U undo · J/K move
              </span>
            )}
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}
