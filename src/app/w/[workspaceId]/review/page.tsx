"use client";

import * as React from "react";
import { use } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Check, CheckCircle2, CircleDashed, ListChecks, Pencil, SkipForward, Target, Trash2, X } from "lucide-react";
import { useDatasetContext } from "@/components/workspace/dataset-context";
import { useWorkbench } from "@/hooks/use-datasets";
import { useUpsertReview } from "@/hooks/use-reviews";
import { useTelemetry } from "@/hooks/use-telemetry";
import { useDeleteReviewPlan, useReviewPlans } from "@/hooks/use-research";
import { PageHeader } from "@/components/workspace/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Panel, PanelBody } from "@/components/ui/panel";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { QueueBuilder } from "@/components/review/queue-builder";
import { ReviewCard, type ReviewAction } from "@/components/review/review-card";
import { PriorityBadge, ReasonChips } from "@/components/review/reason-chips";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { resolveSettings } from "@/lib/decision-models/catalog";
import { getStrategy, isStrategyId } from "@/lib/review-selection/strategies";
import type { ReviewPlanDto, ReviewPlanItem } from "@/lib/review-plans/types";
import type { DatasetRowDto, PredictionDto } from "@/types/workbench";
import { cn } from "@/lib/utils";

type Mode = "budget" | "threshold";
type StatusFilter = "TODO" | "DONE" | "ALL";

interface QueueEntry {
  prediction: PredictionDto;
  row: DatasetRowDto;
  planItem?: ReviewPlanItem;
}

const isDone = (p: PredictionDto) => p.review?.status === "CONFIRMED" || p.review?.status === "CORRECTED";

export default function ReviewPage({ params }: PageProps<"/w/[workspaceId]/review">) {
  const { workspaceId } = use(params);
  const searchParams = useSearchParams();
  const { datasetId } = useDatasetContext();
  const { data: workbench, isLoading, isError, refetch } = useWorkbench(datasetId ?? undefined);
  const upsertReview = useUpsertReview(datasetId ?? "");
  const track = useTelemetry(workspaceId);

  const smartColumns = React.useMemo(() => workbench?.smartColumns.filter((sc) => sc.activeVersion) ?? [], [workbench]);
  const [smartColumnId, setSmartColumnId] = React.useState<string | null>(searchParams.get("sc"));
  React.useEffect(() => {
    if ((!smartColumnId || !smartColumns.some((s) => s.id === smartColumnId)) && smartColumns.length > 0) setSmartColumnId(smartColumns[0].id);
  }, [smartColumnId, smartColumns]);
  const current = smartColumns.find((sc) => sc.id === smartColumnId) ?? null;
  const version = current?.activeVersion ?? null;

  const [mode, setMode] = React.useState<Mode>("budget");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("TODO");
  const [index, setIndex] = React.useState(0);

  // Threshold mode — defaults to the column's own review threshold.
  const columnThreshold = Math.round(resolveSettings(version?.settings).confidenceThreshold * 100);
  const [thresholdOverride, setThresholdOverride] = React.useState<{ sc: string | null; value: number } | null>(null);
  const threshold = thresholdOverride && thresholdOverride.sc === smartColumnId ? thresholdOverride.value : columnThreshold;

  // Budget mode — the frozen plan being worked.
  const { data: plansData } = useReviewPlans(current?.id);
  const deletePlan = useDeleteReviewPlan(current?.id ?? "");
  const confirm = useConfirm();
  const plans = React.useMemo(() => (plansData?.plans ?? []).filter((p) => p.smartColumnVersionId === version?.id), [plansData, version?.id]);
  const [planId, setPlanId] = React.useState<string | null>(null);
  const [building, setBuilding] = React.useState(false);
  React.useEffect(() => {
    setPlanId(null);
    setBuilding(false);
  }, [smartColumnId]);
  const plan: ReviewPlanDto | null = plans.find((p) => p.id === planId) ?? (planId === null ? (plans[0] ?? null) : null);
  const showBuilder = building || (mode === "budget" && !plan);

  const predictionsById = React.useMemo(() => new Map((workbench?.predictions ?? []).map((p) => [p.id, p])), [workbench]);
  const rowsById = React.useMemo(() => new Map((workbench?.rows ?? []).map((r) => [r.id, r])), [workbench]);
  const pool = React.useMemo(
    () => (workbench?.predictions ?? []).filter((p) => p.smartColumnVersionId === version?.id && p.status === "SUCCESS"),
    [workbench, version?.id],
  );

  const all: QueueEntry[] = React.useMemo(() => {
    if (!version) return [];
    if (mode === "budget") {
      if (!plan) return [];
      return plan.items
        .map((it): QueueEntry | null => {
          const prediction = predictionsById.get(it.predictionId);
          const row = prediction && rowsById.get(prediction.datasetRowId);
          return prediction && row ? { prediction, row, planItem: it } : null;
        })
        .filter((e): e is QueueEntry => e !== null);
    }
    return pool
      .filter((p) => (p.confidence ?? 1) < threshold / 100)
      .map((p) => ({ prediction: p, row: rowsById.get(p.datasetRowId)! }))
      .filter((e) => e.row)
      .sort((a, b) => (a.prediction.confidence ?? 0) - (b.prediction.confidence ?? 0));
  }, [version, mode, plan, predictionsById, rowsById, pool, threshold]);

  const queue = React.useMemo(
    () =>
      all.filter((e) => {
        const s = e.prediction.review?.status ?? "NOT_REVIEWED";
        if (statusFilter === "ALL") return true;
        if (statusFilter === "DONE") return s === "CONFIRMED" || s === "CORRECTED";
        return s === "NOT_REVIEWED" || s === "SKIPPED";
      }),
    [all, statusFilter],
  );

  // Keep the cursor on the same record when the filtered list shifts under it.
  const currentId = queue[index]?.prediction.id;
  const lastIdRef = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    setIndex(0);
  }, [smartColumnId, mode, plan?.id, threshold, statusFilter]);
  React.useEffect(() => {
    if (currentId) lastIdRef.current = currentId;
  }, [currentId]);
  React.useEffect(() => {
    if (index >= queue.length && queue.length > 0) setIndex(queue.length - 1);
  }, [index, queue.length]);

  // J/K and arrow keys move through the queue.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j" || e.key === "ArrowDown") setIndex((i) => Math.min(queue.length - 1, i + 1));
      else if (e.key === "k" || e.key === "ArrowUp") setIndex((i) => Math.max(0, i - 1));
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [queue.length]);

  const entry = queue[index];

  const act = React.useCallback(
    async (status: ReviewAction, value?: string | null) => {
      if (!entry) return;
      try {
        await upsertReview.mutateAsync({
          predictionId: entry.prediction.id,
          status,
          reviewedValue: status === "NOT_REVIEWED" ? null : (value ?? entry.prediction.predictedLabel),
        });
        track("review_completed", { status, mode, strategy: plan?.strategy });
        // In the to-do view the record drops out and the next one slides in;
        // elsewhere, advance explicitly.
        if (statusFilter === "ALL" || (statusFilter === "DONE" && status !== "NOT_REVIEWED")) setIndex((i) => Math.min(queue.length - 1, i + 1));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to save review.");
      }
    },
    [entry, upsertReview, track, mode, plan?.strategy, statusFilter, queue.length],
  );

  const progress = React.useMemo(() => {
    const done = all.filter((e) => isDone(e.prediction));
    const corrected = done.filter((e) => e.prediction.review?.status === "CORRECTED").length;
    return { total: all.length, done: done.length, corrected, skipped: all.filter((e) => e.prediction.review?.status === "SKIPPED").length };
  }, [all]);

  async function removePlan(p: ReviewPlanDto) {
    const ok = await confirm({
      title: "Delete this review queue?",
      description: "Reviews you've already recorded are kept. Only the queue and its ordering are removed.",
      confirmLabel: "Delete queue",
    });
    if (!ok) return;
    try {
      await deletePlan.mutateAsync(p.id);
      setPlanId(null);
      toast.success("Queue deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't delete the queue.");
    }
  }

  const strategyName = (id: string) => (isStrategyId(id) ? getStrategy(id).name : id);

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col gap-6 overflow-y-auto px-6 py-10 md:px-8">
      <PageHeader
        eyebrow="Human in the loop"
        title="Review"
        description="Spend a fixed review budget on the machine labels most likely to be wrong, or work through everything under a confidence threshold."
      />

      {isLoading && <TableSkeleton />}
      {isError && <ErrorState onRetry={() => refetch()} />}
      {!isLoading && !isError && (!datasetId || !workbench) && (
        <EmptyState icon={ListChecks} title="No dataset selected" description="Pick or upload a dataset from the Data tab first." />
      )}
      {!isLoading && !isError && workbench && smartColumns.length === 0 && (
        <EmptyState icon={ListChecks} title="No Smart Columns yet" description="Create a Smart Column on the Data tab to start reviewing predictions." />
      )}

      {!isLoading && !isError && workbench && current && version && (
        <>
          <Panel>
            <PanelBody className="flex flex-col gap-5">
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Smart Column</span>
                  <Select value={smartColumnId ?? ""} onValueChange={setSmartColumnId}>
                    <SelectTrigger className="w-52">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {smartColumns.map((sc) => (
                        <SelectItem key={sc.id} value={sc.id}>
                          {sc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mode</span>
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-xs font-medium">
                    {(
                      [
                        { v: "budget", label: "Review budget" },
                        { v: "threshold", label: "Confidence threshold" },
                      ] as const
                    ).map((o) => (
                      <button
                        key={o.v}
                        type="button"
                        onClick={() => {
                          setMode(o.v);
                          setBuilding(false);
                        }}
                        className={cn(
                          "relative rounded-lg px-3 py-1.5 transition-colors",
                          mode === o.v ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {mode === o.v && <motion.span layoutId="review-mode" className="absolute inset-0 rounded-lg bg-surface shadow-flat-sm" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
                        <span className="relative whitespace-nowrap">{o.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {mode === "budget" && plans.length > 0 && !showBuilder && (
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Queue</span>
                    <div className="flex items-center gap-2">
                      <Select value={plan?.id ?? ""} onValueChange={setPlanId}>
                        <SelectTrigger className="min-w-0 flex-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {plans.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {strategyName(p.strategy)} · {p.items.length.toLocaleString()} rows · {formatDistanceToNow(new Date(p.createdAt), { addSuffix: true })}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {plan && (
                        <Button variant="ghost" size="icon-sm" onClick={() => removePlan(plan)} aria-label="Delete queue" title="Delete queue">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setBuilding(true)}>
                        New queue
                      </Button>
                    </div>
                  </div>
                )}

                {mode === "threshold" && (
                  <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Confidence &lt; {threshold}%</span>
                    <Slider min={0} max={100} step={1} value={[threshold]} onValueChange={([v]) => setThresholdOverride({ sc: smartColumnId, value: v })} />
                  </div>
                )}
              </div>

              {mode === "budget" && showBuilder && datasetId && (
                <div className="border-t border-border pt-5">
                  <QueueBuilder
                    workspaceId={workspaceId}
                    smartColumn={current}
                    datasetId={datasetId}
                    poolSize={pool.length}
                    onCreated={(p) => {
                      setPlanId(p.id);
                      setBuilding(false);
                      setStatusFilter("TODO");
                    }}
                  />
                  {building && (
                    <div className="mt-2 flex justify-end">
                      <Button variant="ghost" size="sm" onClick={() => setBuilding(false)}>
                        <X className="h-3.5 w-3.5" /> Cancel
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </PanelBody>
          </Panel>

          {!(mode === "budget" && showBuilder) && (
            <>
              <ProgressSummary progress={progress} plan={mode === "budget" ? plan : null} strategyName={plan ? strategyName(plan.strategy) : null} />

              <div className="flex items-center gap-1 text-xs">
                {(
                  [
                    { v: "TODO", label: "To review", icon: CircleDashed },
                    { v: "DONE", label: "Done", icon: CheckCircle2 },
                    { v: "ALL", label: "All", icon: ListChecks },
                  ] as const
                ).map((f) => (
                  <Button key={f.v} size="sm" variant={statusFilter === f.v ? "secondary" : "ghost"} onClick={() => setStatusFilter(f.v)}>
                    <f.icon className="h-3.5 w-3.5" /> {f.label}
                  </Button>
                ))}
              </div>

              {queue.length === 0 ? (
                <EmptyState
                  icon={Check}
                  title={all.length > 0 && statusFilter === "TODO" ? "Queue finished" : "Nothing here"}
                  description={
                    all.length > 0 && statusFilter === "TODO"
                      ? `You've reviewed all ${all.length.toLocaleString()} records and corrected ${progress.corrected.toLocaleString()}.`
                      : mode === "threshold"
                        ? "Nothing matches. Raise the confidence threshold or change the filter."
                        : "Nothing matches this filter."
                  }
                />
              ) : (
                <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
                  <QueueList queue={queue} index={index} onSelect={setIndex} />
                  <AnimatePresence mode="wait">
                    {entry && (
                      <motion.div
                        key={entry.prediction.id}
                        initial={{ opacity: 0, x: 12 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -12 }}
                        transition={{ duration: 0.15 }}
                        className="min-w-0"
                      >
                        <ReviewCard
                          version={version}
                          prediction={entry.prediction}
                          row={entry.row}
                          planItem={entry.planItem}
                          position={{ index, total: queue.length }}
                          onAct={act}
                          pending={upsertReview.isPending}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function ProgressSummary({
  progress,
  plan,
  strategyName,
}: {
  progress: { total: number; done: number; corrected: number; skipped: number };
  plan: ReviewPlanDto | null;
  strategyName: string | null;
}) {
  const hitRate = progress.done ? progress.corrected / progress.done : null;
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Stat label={plan ? `${strategyName} queue` : "In range"} value={progress.total.toLocaleString()} hint={plan ? `seed ${plan.seed}` : "records under the threshold"} />
      <div className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3 sm:col-span-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Reviewed</p>
        <p className="font-display text-2xl font-semibold tabular-nums">
          {progress.done.toLocaleString()}
          <span className="text-sm text-muted-foreground"> / {progress.total.toLocaleString()}</span>
        </p>
        <ProgressBar value={progress.done} max={Math.max(1, progress.total)} />
      </div>
      <Stat label="Corrected" value={progress.corrected.toLocaleString()} hint="machine labels that were wrong" icon={Pencil} />
      <Stat
        label="Hit rate"
        value={hitRate === null ? "—" : `${Math.round(hitRate * 100)}%`}
        hint={progress.skipped ? `${progress.skipped} skipped` : "corrections per review"}
        icon={Target}
      />
    </div>
  );
}

function Stat({ label, value, hint, icon: Icon }: { label: string; value: string; hint?: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-border bg-surface p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {Icon && <Icon className="h-3 w-3" />} {label}
      </p>
      <p className="font-display text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="truncate text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function QueueList({ queue, index, onSelect }: { queue: QueueEntry[]; index: number; onSelect: (i: number) => void }) {
  const activeRef = React.useRef<HTMLButtonElement | null>(null);
  React.useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <Panel className="max-h-[36rem] min-w-0 overflow-y-auto p-1.5 lg:sticky lg:top-0">
      <ul className="flex flex-col gap-0.5">
        {queue.map((e, i) => {
          const s = e.prediction.review?.status ?? "NOT_REVIEWED";
          const StatusIcon = s === "CONFIRMED" ? Check : s === "CORRECTED" ? Pencil : s === "SKIPPED" ? SkipForward : null;
          return (
            <li key={e.prediction.id}>
              <button
                ref={i === index ? activeRef : undefined}
                type="button"
                onClick={() => onSelect(i)}
                className={cn(
                  "flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors",
                  i === index ? "bg-muted ring-1 ring-border" : "hover:bg-muted/60",
                )}
              >
                <span className="flex items-center gap-2 text-xs">
                  <span className="w-7 shrink-0 font-mono text-muted-foreground">{e.planItem?.rank ?? i + 1}</span>
                  <span className="font-medium">Row {e.row.rowIndex + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{e.prediction.predictedLabel}</span>
                  {StatusIcon ? (
                    <StatusIcon className={cn("h-3.5 w-3.5 shrink-0", s === "CORRECTED" ? "text-warning" : s === "CONFIRMED" ? "text-success" : "text-muted-foreground")} />
                  ) : e.planItem ? (
                    <PriorityBadge priority={e.planItem.priority} />
                  ) : (
                    <Badge tone="muted">{Math.round((e.prediction.confidence ?? 0) * 100)}%</Badge>
                  )}
                </span>
                {e.planItem && e.planItem.reasons.length > 0 && <ReasonChips reasons={e.planItem.reasons} max={2} className="pl-9" />}
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
