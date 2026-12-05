"use client";

import * as React from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Download, FlaskConical, Play, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label } from "@/components/ui/input";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, InlineSpinner } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useCreateExperiment, useDeleteExperiment, useEmbeddings, useExperiment, useExperiments, type EvaluationResponse } from "@/hooks/use-research";
import { STRATEGIES, type StrategyId } from "@/lib/review-selection/strategies";
import { DEFAULT_BUDGETS, type StrategyResult } from "@/lib/review-selection/simulate";
import { embeddingKey, ENCODERS, type EncoderId } from "@/lib/embeddings/encoders";
import type { ExperimentConfig, ExperimentResults } from "@/lib/evaluation/types";
import type { WorkbenchSmartColumnDto } from "@/types/workbench";
import { CurveChart, Legend, MAX_HIGHLIGHT, type CurveSeries } from "./charts";
import { cn } from "@/lib/utils";

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}`);

const FAMILY_LABEL = { proposed: "Proposed", baseline: "Baselines", ablation: "Ablations" } as const;
const DEFAULT_ON: StrategyId[] = STRATEGIES.map((s) => s.id);

export function ExperimentForm({
  workspaceId,
  smartColumn,
  evaluation,
  onCreated,
}: {
  workspaceId: string;
  smartColumn: WorkbenchSmartColumnDto;
  evaluation: EvaluationResponse;
  onCreated: (id: string) => void;
}) {
  const create = useCreateExperiment(workspaceId);
  const { data: emb } = useEmbeddings(smartColumn.datasetId);
  const annotators = evaluation.annotators;
  const [name, setName] = React.useState(`${smartColumn.name} · ${new Date().toLocaleDateString()}`);
  const [primary, setPrimary] = React.useState("column");
  const [peers, setPeers] = React.useState<string[] | null>(null);
  const [strategies, setStrategies] = React.useState<StrategyId[]>(DEFAULT_ON);
  const [budgetsText, setBudgetsText] = React.useState(DEFAULT_BUDGETS.map((b) => b * 100).join(", "));
  const [seeds, setSeeds] = React.useState(5);
  const [resamples, setResamples] = React.useState(1000);
  const [baseline, setBaseline] = React.useState<StrategyId>("least-confidence");
  const sourceColumns = smartColumn.activeVersion?.sourceColumns ?? [];
  const readyEncoders = ENCODERS.filter((e) => {
    const s = emb?.spaces.find((sp) => sp.key === embeddingKey(e.id, sourceColumns));
    return s && emb && s.count >= emb.rowCount;
  });
  const [encoder, setEncoder] = React.useState<EncoderId | "none">("none");
  React.useEffect(() => {
    if (encoder === "none" && readyEncoders[0]) setEncoder(readyEncoders[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyEncoders.length]);

  const peerOptions = annotators.filter((a) => a.ref !== primary && a.answered > 0);
  const selectedPeers = peers ?? peerOptions.map((a) => a.ref);
  const budgets = budgetsText
    .split(/[,\s]+/)
    .map(Number)
    .filter((b) => Number.isFinite(b) && b > 0 && b <= 100)
    .map((b) => b / 100);
  const needsEmbeddings = strategies.some((id) => STRATEGIES.find((s) => s.id === id)?.requires.embeddings);

  async function run() {
    const config: ExperimentConfig = {
      strategies: strategies.map((id) => ({ id })),
      budgets,
      seeds,
      resamples,
      baseline: strategies.includes(baseline) ? baseline : strategies[0],
      primary,
      peers: selectedPeers.filter((p) => p !== primary),
      encoder: encoder === "none" ? null : encoder,
    };
    try {
      const { experiment } = await create.mutateAsync({ smartColumnId: smartColumn.id, name: name.trim() || "Experiment", config });
      toast.success("Experiment queued.");
      onCreated(experiment.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't start the experiment.");
    }
  }

  const toggle = (id: StrategyId, on: boolean) => setStrategies((s) => (on ? [...s, id] : s.filter((x) => x !== id)));

  return (
    <Panel>
      <PanelHeader>
        <PanelTitle className="flex items-center gap-2">
          <FlaskConical className="h-3.5 w-3.5 text-muted-foreground" /> New simulated-review experiment
        </PanelTitle>
      </PanelHeader>
      <PanelBody className="flex flex-col gap-5">
        <p className="text-xs text-muted-foreground">
          Each strategy picks records to review without seeing the reference labels. The reference then plays a perfect reviewer: every picked record
          that was wrong gets corrected. Confidence intervals resample records with each selection held fixed, and every strategy is scored on the same
          resamples, so comparisons are paired.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-1.5 md:col-span-1">
            <Label htmlFor="exp-name">Name</Label>
            <Input id="exp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Annotations under review</Label>
            <Select
              value={primary}
              onValueChange={(v) => {
                setPrimary(v);
                setPeers(null);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {annotators
                  .filter((a) => a.answered > 0)
                  .map((a) => (
                    <SelectItem key={a.ref} value={a.ref}>
                      {a.model}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Embeddings</Label>
            <Select value={encoder} onValueChange={(v) => setEncoder(v as EncoderId | "none")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None (diversity strategies skipped)</SelectItem>
                {ENCODERS.map((e) => (
                  <SelectItem key={e.id} value={e.id} disabled={!readyEncoders.includes(e)}>
                    {e.name}
                    {!readyEncoders.includes(e) ? " · not computed" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>Peer annotators</Label>
          {peerOptions.length === 0 ? (
            <p className="text-xs text-muted-foreground">None. Add a comparison model above to test disagreement-based strategies.</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {peerOptions.map((a) => (
                <label key={a.ref} className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={selectedPeers.includes(a.ref)}
                    onCheckedChange={(v) => setPeers(v === true ? [...selectedPeers, a.ref] : selectedPeers.filter((r) => r !== a.ref))}
                  />
                  {a.model}
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <Label>Strategies</Label>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setStrategies(DEFAULT_ON)}>
                All
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setStrategies(STRATEGIES.filter((s) => s.family !== "ablation").map((s) => s.id))}>
                No ablations
              </Button>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {(["proposed", "baseline", "ablation"] as const).map((family) => (
              <div key={family} className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{FAMILY_LABEL[family]}</p>
                {STRATEGIES.filter((s) => s.family === family).map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-start gap-2 text-xs" title={s.description}>
                    <Checkbox className="mt-0.5" checked={strategies.includes(s.id)} onCheckedChange={(v) => toggle(s.id, v === true)} />
                    <span>
                      {s.name}
                      {s.requires.embeddings && encoder === "none" && <span className="text-warning"> · needs embeddings</span>}
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <Label htmlFor="exp-budgets">Budgets (% of records)</Label>
            <Input id="exp-budgets" value={budgetsText} onChange={(e) => setBudgetsText(e.target.value)} className="font-mono text-xs" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exp-seeds">Seeds</Label>
            <Input id="exp-seeds" type="number" min={1} max={50} value={seeds} onChange={(e) => setSeeds(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exp-resamples">Bootstrap resamples</Label>
            <Input id="exp-resamples" type="number" min={0} max={10000} step={100} value={resamples} onChange={(e) => setResamples(Math.max(0, Math.min(10000, Number(e.target.value) || 0)))} />
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>Compare against</Label>
            <Select value={baseline} onValueChange={(v) => setBaseline(v as StrategyId)}>
              <SelectTrigger className="w-60">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STRATEGIES.filter((s) => strategies.includes(s.id)).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3">
            {needsEmbeddings && encoder === "none" && <span className="text-xs text-warning">Diversity strategies will be skipped without embeddings.</span>}
            <Button variant="ai" onClick={run} loading={create.isPending} disabled={!strategies.length || !budgets.length}>
              {!create.isPending && <Play className="h-4 w-4" />} Run experiment
            </Button>
          </div>
        </div>
      </PanelBody>
    </Panel>
  );
}

export function ExperimentList({ workspaceId, smartColumnId, selected, onSelect }: { workspaceId: string; smartColumnId: string; selected: string | null; onSelect: (id: string | null) => void }) {
  const { data } = useExperiments(workspaceId, smartColumnId);
  const remove = useDeleteExperiment(workspaceId);
  const confirm = useConfirm();
  const experiments = data?.experiments ?? [];
  if (!experiments.length) return null;
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Experiments</PanelTitle>
        <span className="text-xs text-muted-foreground">{experiments.length}</span>
      </PanelHeader>
      <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto">
        {experiments.map((e) => (
          <li key={e.id} className={cn("flex items-center gap-3 px-4 py-2.5", selected === e.id && "bg-muted/50")}>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onSelect(e.id)}>
              <p className="truncate text-sm font-medium">{e.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {e.config.strategies.length} strategies × {e.config.budgets.length} budgets · {formatDistanceToNow(new Date(e.createdAt), { addSuffix: true })}
              </p>
            </button>
            <Badge tone={e.status === "COMPLETED" ? "success" : e.status === "FAILED" ? "danger" : "muted"}>
              {e.status === "RUNNING" || e.status === "QUEUED" ? <InlineSpinner className="h-3 w-3" /> : null}
              {e.status.toLowerCase()}
            </Badge>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${e.name}`}
              onClick={async () => {
                if (!(await confirm({ title: `Delete “${e.name}”?`, description: "Its saved results are removed.", confirmLabel: "Delete" }))) return;
                try {
                  await remove.mutateAsync(e.id);
                  if (selected === e.id) onSelect(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Couldn't delete.");
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

type Metric = "errorRecall" | "precision" | "postAccuracy" | "hpec";
const METRICS: { v: Metric; label: string; axis: string; higher: boolean }[] = [
  { v: "errorRecall", label: "Error recall (ER@B)", axis: "Errors found", higher: true },
  { v: "precision", label: "Review precision", axis: "Reviews that were errors", higher: true },
  { v: "postAccuracy", label: "Post-review accuracy", axis: "Dataset accuracy", higher: true },
  { v: "hpec", label: "Reviews per error (HPEC)", axis: "Reviews / error", higher: false },
];

const DEFAULT_HIGHLIGHT: StrategyId[] = ["cars", "least-confidence", "jsd", "entropy-kcenter", "random"];

export function ExperimentResultsView({ experimentId }: { experimentId: string }) {
  const { data, isLoading } = useExperiment(experimentId);
  const [metric, setMetric] = React.useState<Metric>("errorRecall");
  const [highlight, setHighlight] = React.useState<string[] | null>(null);
  const exp = data?.experiment;

  if (isLoading || !exp) return <InlineSpinner />;
  if (exp.status === "FAILED") return <EmptyState icon={FlaskConical} title="Experiment failed" description={exp.error ?? "Unknown error."} />;
  if (!exp.results) {
    const job = (exp as unknown as { jobs?: { completedItems: number; totalItems: number }[] }).jobs?.[0];
    return (
      <Panel>
        <PanelBody className="flex items-center gap-3 text-sm">
          <InlineSpinner /> Running {exp.name}…
          {job && <ProgressBar value={job.completedItems} max={Math.max(1, job.totalItems)} className="max-w-60 flex-1" />}
        </PanelBody>
      </Panel>
    );
  }
  const results = exp.results as ExperimentResults;
  const sim = results.simulation;
  const available = sim.strategies.filter((s) => !s.unavailable);
  const hi = (highlight ?? DEFAULT_HIGHLIGHT.filter((k) => available.some((s) => s.key === k))).slice(0, MAX_HIGHLIGHT);
  // Colour follows the strategy's catalog position, never its rank.
  const slot = new Map(STRATEGIES.map((s) => s.id).filter((id) => hi.includes(id)).map((id, i) => [id as string, i]));
  for (const k of hi) if (!slot.has(k)) slot.set(k, slot.size);
  const m = METRICS.find((x) => x.v === metric)!;

  const series: CurveSeries[] = available.map((s) => ({
    key: s.key,
    name: s.name,
    colorIndex: slot.get(s.key),
    points: s.curve.map((c) => ({ x: c.target, y: c[metric] })),
  }));
  if (metric === "errorRecall") series.push({ key: "oracle", name: "Oracle", dashed: true, points: sim.reference.map((r) => ({ x: r.budget, y: r.oracle })) });
  const hpecMax = Math.max(1, ...available.flatMap((s) => s.curve.map((c) => c.hpec ?? 0)));

  const exportHref = (format: string) => `/api/experiments/${experimentId}/export?format=${format}`;
  const baselineName = sim.strategies.find((s) => s.key === sim.baseline)?.name;
  const sorted = [...available].sort((a, b) => (b.auedc ?? -1) - (a.auedc ?? -1));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Records scored" value={sim.n.toLocaleString()} hint={results.droppedNoGold ? `${results.droppedNoGold} without a reference` : undefined} />
        <Stat label="Annotation errors" value={sim.errors.toLocaleString()} hint={`${pct(sim.errorRate)}% error rate`} />
        <Stat label="Annotator" value={results.primaryModel} hint={`accuracy ${pct(results.quality.accuracy)}%`} />
        <Stat label="Peers" value={results.peerModels.length ? results.peerModels.join(", ") : "none"} hint={`${sim.config.seeds} seeds · ${sim.config.resamples} resamples`} />
      </div>
      {sim.errors < 30 && (
        <p className="rounded-xl border border-warning/40 bg-warning-muted/40 px-3 py-2 text-xs">
          Only {sim.errors} errors to find. Differences between strategies here are mostly noise. Use more rows or a harder task before drawing conclusions.
        </p>
      )}

      <Panel>
        <PanelHeader className="flex-wrap">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-xs font-medium sm:grid-cols-4">
            {METRICS.map((x) => (
              <button
                key={x.v}
                type="button"
                onClick={() => setMetric(x.v)}
                className={cn("rounded-lg px-2.5 py-1 transition-colors", metric === x.v ? "bg-surface text-foreground shadow-flat-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {x.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1">
            {(["csv", "latex", "json"] as const).map((f) => (
              <a key={f} href={exportHref(f)} className={buttonVariants({ variant: "outline", size: "sm" })} download>
                <Download className="h-3.5 w-3.5" /> {f === "latex" ? "LaTeX" : f.toUpperCase()}
              </a>
            ))}
          </div>
        </PanelHeader>
        <PanelBody className="flex flex-col gap-3">
          <CurveChart series={series} yLabel={m.axis} yDomain={metric === "hpec" ? [0, Math.ceil(hpecMax)] : metric === "postAccuracy" ? ["auto", "auto"] : [0, 1]} yFormat={metric === "hpec" ? (v) => v.toFixed(1) : undefined} />
          <Legend items={[...series.filter((s) => s.colorIndex !== undefined || s.dashed).map((s) => ({ name: s.name, colorIndex: s.colorIndex, dashed: s.dashed })), { name: "Other strategies" }]} />
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Highlight (up to {MAX_HIGHLIGHT}):</span>
            {available.map((s) => {
              const on = hi.includes(s.key);
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setHighlight(on ? hi.filter((k) => k !== s.key) : hi.length < MAX_HIGHLIGHT ? [...hi, s.key] : hi)}
                  className={cn("rounded-full border px-2 py-0.5 transition-colors", on ? "border-foreground/40 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground")}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader>
          <PanelTitle>{m.label} by budget</PanelTitle>
          <span className="text-xs text-muted-foreground">
            95% bootstrap CI{baselineName ? ` · Δ and p vs ${baselineName} (paired)` : ""}
          </span>
        </PanelHeader>
        <PanelBody className="overflow-x-auto p-0">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Strategy</th>
                {sim.budgets.map((b) => (
                  <th key={b} className="px-2 py-2 text-right font-medium">
                    {Math.round(b * 1000) / 10}%
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium" title="Mean error recall over the budget grid">
                  AUEDC
                </th>
                <th className="px-3 py-2 text-right font-medium" title="0 = random, 1 = oracle">
                  nAUEDC
                </th>
                <th className="px-3 py-2 text-right font-medium" title="Error-detection AUROC of the strategy's risk score">
                  AUROC
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((s) => (
                <ResultRow key={s.key} s={s} metric={metric} budgets={sim.budgets} isBaseline={s.key === sim.baseline} />
              ))}
              {sim.strategies
                .filter((s) => s.unavailable)
                .map((s) => (
                  <tr key={s.key} className="border-b border-border/60 text-muted-foreground">
                    <td className="px-4 py-2">{s.name}</td>
                    <td colSpan={sim.budgets.length + 3} className="px-2 py-2">
                      skipped: {s.unavailable}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </PanelBody>
      </Panel>
    </div>
  );
}

function ResultRow({ s, metric, budgets, isBaseline }: { s: StrategyResult; metric: Metric; budgets: number[]; isBaseline: boolean }) {
  const ciKey = metric === "errorRecall" ? "errorRecallCi" : metric === "precision" ? "precisionCi" : metric === "postAccuracy" ? "postAccuracyCi" : null;
  return (
    <tr className="border-b border-border/60 last:border-0">
      <td className="whitespace-nowrap px-4 py-2">
        <span className="font-medium">{s.name}</span>
        {isBaseline && <span className="ml-1.5 text-[10px] text-muted-foreground">baseline</span>}
      </td>
      {budgets.map((b) => {
        const c = s.curve.find((x) => x.target === b);
        if (!c) return <td key={b} />;
        const v = c[metric];
        const ci = ciKey ? c[ciKey] : null;
        const d = metric === "errorRecall" ? c.vsBaseline : null;
        const sig = d && (d.lo > 0 || d.hi < 0);
        return (
          <td key={b} className="px-2 py-2 text-right align-top font-mono tabular-nums">
            <span className={cn(sig && d!.delta > 0 && "font-semibold text-success", sig && d!.delta < 0 && "text-danger")}>
              {metric === "hpec" ? (v === null ? "—" : v.toFixed(2)) : pct(v)}
            </span>
            {ci && <span className="block text-[10px] text-muted-foreground">{pct(ci.lo, 0)}–{pct(ci.hi, 0)}</span>}
            {d && (
              <span className="block text-[10px] text-muted-foreground" title={`Δ ${pct(d.delta)} pts, 95% CI ${pct(d.lo)} to ${pct(d.hi)}, p = ${d.p.toFixed(3)}`}>
                {d.delta >= 0 ? "+" : ""}
                {pct(d.delta)} {d.p < 0.001 ? "p<.001" : `p=${d.p.toFixed(2)}`}
              </span>
            )}
          </td>
        );
      })}
      <td className="px-3 py-2 text-right align-top font-mono tabular-nums">
        {pct(s.auedc)}
        {s.auedcCi && <span className="block text-[10px] text-muted-foreground">{pct(s.auedcCi.lo, 0)}–{pct(s.auedcCi.hi, 0)}</span>}
      </td>
      <td className="px-3 py-2 text-right align-top font-mono tabular-nums">{s.normalizedAuedc === null ? "—" : s.normalizedAuedc.toFixed(2)}</td>
      <td className="px-3 py-2 text-right align-top font-mono tabular-nums">{s.auroc === null ? "—" : s.auroc.toFixed(3)}</td>
    </tr>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-2xl border border-border bg-surface p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate font-display text-xl font-semibold" title={value}>
        {value}
      </p>
      {hint && <p className="truncate text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
