"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Boxes, GitCompare, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STRATEGIES, type StrategyId } from "@/lib/review-selection/strategies";
import { DEFAULT_ENCODER, embeddingKey, ENCODERS, type EncoderId } from "@/lib/embeddings/encoders";
import { useComparisonRuns, useComputeEmbeddings, useCreateReviewPlan, useEmbeddings } from "@/hooks/use-research";
import type { ReviewPlanDto } from "@/lib/review-plans/types";
import type { WorkbenchSmartColumnDto } from "@/types/workbench";
import { cn } from "@/lib/utils";

const FAMILY_LABEL = { proposed: "Recommended", baseline: "Baselines", ablation: "Ablations" } as const;

/** Picks a strategy, budget and the evidence it may use (comparison models,
 * embeddings), then freezes the result into a review plan. */
export function QueueBuilder({
  workspaceId,
  smartColumn,
  datasetId,
  poolSize,
  onCreated,
}: {
  workspaceId: string;
  smartColumn: WorkbenchSmartColumnDto;
  datasetId: string;
  /** Predictions that could be reviewed (successful ones). */
  poolSize: number;
  onCreated: (plan: ReviewPlanDto) => void;
}) {
  const [strategy, setStrategy] = React.useState<StrategyId>("cars");
  const [budgetPct, setBudgetPct] = React.useState(10);
  const [excludeReviewed, setExcludeReviewed] = React.useState(true);
  const [encoder, setEncoder] = React.useState<EncoderId>(DEFAULT_ENCODER);
  const [peerIds, setPeerIds] = React.useState<string[] | null>(null);
  const create = useCreateReviewPlan(smartColumn.id);
  const { data: runsData } = useComparisonRuns(smartColumn.id);
  const { data: emb } = useEmbeddings(datasetId);
  const compute = useComputeEmbeddings(datasetId);

  const def = STRATEGIES.find((s) => s.id === strategy)!;
  const usableRuns = (runsData?.runs ?? []).filter((r) => r.succeeded > 0);
  const selectedPeers = peerIds ?? usableRuns.map((r) => r.id);
  const budget = Math.max(1, Math.round((budgetPct / 100) * poolSize));
  const usesPeers = def.requires.peers || def.id.startsWith("cars") || def.id === "committee-risk";
  const usesEmbeddings = def.requires.embeddings || (def.id.startsWith("cars") && def.id !== "cars-no-diversity");
  const sourceColumns = smartColumn.activeVersion?.sourceColumns ?? [];
  const key = embeddingKey(encoder, sourceColumns);
  const space = emb?.spaces.find((s) => s.key === key);
  const computing = emb?.active.find((j) => j.payload && embeddingKey(j.payload.encoder, j.payload.sourceColumns) === key);
  const embeddingsReady = Boolean(space && emb && space.count >= emb.rowCount);
  const blocked = (def.requires.embeddings && !embeddingsReady) || (def.requires.peers && selectedPeers.length === 0);

  async function build() {
    try {
      const { plan, warning } = await create.mutateAsync({
        strategy,
        budget,
        excludeReviewed,
        peerRunIds: selectedPeers,
        encoder: usesEmbeddings && embeddingsReady ? encoder : null,
      });
      if (warning) toast.warning(warning);
      toast.success(`Queued ${plan.items.length.toLocaleString()} records with ${def.name}.`);
      onCreated(plan);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't build the review queue.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Review strategy</span>
          <Select value={strategy} onValueChange={(v) => setStrategy(v as StrategyId)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["proposed", "baseline", "ablation"] as const).map((family) => (
                <SelectGroup key={family}>
                  <p className="px-2 pb-1 pt-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{FAMILY_LABEL[family]}</p>
                  {STRATEGIES.filter((s) => s.family === family).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{def.description}</p>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Review budget
            <span className="font-mono normal-case tracking-normal text-foreground">
              {budget.toLocaleString()} of {poolSize.toLocaleString()} rows
            </span>
          </span>
          <div className="flex items-center gap-3">
            <Slider min={1} max={100} step={1} value={[budgetPct]} onValueChange={([v]) => setBudgetPct(v)} aria-label="Review budget" className="flex-1" />
            <div className="relative w-20">
              <Input
                type="number"
                min={1}
                max={100}
                value={budgetPct}
                onChange={(e) => setBudgetPct(Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                className="pr-6 text-right font-mono text-xs"
                aria-label="Budget percent"
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox checked={excludeReviewed} onCheckedChange={(v) => setExcludeReviewed(v === true)} />
            Skip records someone already confirmed or corrected
          </label>
        </div>
      </div>

      {(usesPeers || usesEmbeddings) && (
        <div className="grid gap-3 md:grid-cols-2">
          {usesPeers && (
            <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <p className="flex items-center gap-2 text-xs font-semibold">
                <GitCompare className="h-3.5 w-3.5 text-muted-foreground" /> Second opinions
              </p>
              {usableRuns.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No comparison models on this column.{" "}
                  {def.requires.peers ? "This strategy needs one." : "It still works, using only this column's model."}{" "}
                  <Link href={`/w/${workspaceId}/evaluate?sc=${smartColumn.id}`} className="text-primary underline-offset-4 hover:underline">
                    Add one in Evaluate →
                  </Link>
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {usableRuns.map((r) => (
                    <label key={r.id} className="flex cursor-pointer items-center gap-2 text-xs">
                      <Checkbox
                        checked={selectedPeers.includes(r.id)}
                        onCheckedChange={(v) => setPeerIds(v === true ? [...selectedPeers, r.id] : selectedPeers.filter((id) => id !== r.id))}
                      />
                      <span className="font-medium">{r.modelName}</span>
                      <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                        {Math.round((r.succeeded / Math.max(1, r.totalRows)) * 100)}% rows
                        {r.agreement !== null && ` · agrees ${Math.round(r.agreement * 100)}%`}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {usesEmbeddings && (
            <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <p className="flex items-center gap-2 text-xs font-semibold">
                <Boxes className="h-3.5 w-3.5 text-muted-foreground" /> Diversity embeddings
              </p>
              <div className="flex items-center gap-2">
                <Select value={encoder} onValueChange={(v) => setEncoder(v as EncoderId)}>
                  <SelectTrigger className="h-8 flex-1 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ENCODERS.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {embeddingsReady ? (
                  <Badge tone="success">Ready</Badge>
                ) : computing ? (
                  <Badge tone="muted">
                    {computing.completedItems.toLocaleString()}/{computing.totalItems.toLocaleString()}
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={compute.isPending}
                    onClick={() =>
                      compute
                        .mutateAsync({ encoder, sourceColumns })
                        .then(() => toast.success("Computing embeddings in the background."))
                        .catch((err) => toast.error(err instanceof Error ? err.message : "Couldn't start the embedding job."))
                    }
                  >
                    Compute
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {embeddingsReady
                  ? `${space!.count.toLocaleString()} rows embedded from ${sourceColumns.join(", ")}.`
                  : def.requires.embeddings
                    ? "This strategy needs embeddings of every row."
                    : "Without them CARS skips the diversity term."}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {blocked && <span className="text-xs text-warning">{def.requires.embeddings && !embeddingsReady ? "Compute embeddings first." : "Pick a comparison model first."}</span>}
        <Button variant="ai" onClick={build} loading={create.isPending} disabled={blocked || poolSize === 0} className={cn(blocked && "opacity-60")}>
          {!create.isPending && (def.family === "proposed" ? <Sparkles className="h-4 w-4" /> : <Wand2 className="h-4 w-4" />)} Build review queue
        </Button>
      </div>
    </div>
  );
}
