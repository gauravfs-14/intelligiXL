"use client";

import * as React from "react";
import { toast } from "sonner";
import { Boxes, CheckCircle2, GitCompare, Plus, Tag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useModels } from "@/hooks/use-models";
import { isJobActive } from "@/hooks/use-job";
import {
  useComparisonRuns,
  useComputeEmbeddings,
  useDeleteComparison,
  useEmbeddings,
  useSetReference,
  useStartComparison,
  type EvaluationResponse,
} from "@/hooks/use-research";
import { embeddingKey, ENCODERS } from "@/lib/embeddings/encoders";
import { modelDisplayName, type ModelProviderId } from "@/lib/decision-models/catalog";
import type { DatasetColumnDto, WorkbenchSmartColumnDto } from "@/types/workbench";

const NONE = "__none__";

export function ReferenceCard({
  smartColumn,
  referenceColumn,
  columns,
  evaluation,
}: {
  smartColumn: WorkbenchSmartColumnDto;
  referenceColumn: string | null;
  columns: DatasetColumnDto[];
  evaluation: EvaluationResponse | undefined;
}) {
  const setRef = useSetReference(smartColumn.id, smartColumn.datasetId);
  const sources = new Set(smartColumn.activeVersion?.sourceColumns ?? []);
  const candidates = columns.filter((c) => !sources.has(c.name));
  const labels = evaluation?.summary.labels ?? [];
  const unmatched = evaluation?.summary.unmatchedReference ?? [];
  const [mapping, setMapping] = React.useState<Record<string, string>>({});

  async function save(column: string | null, extra?: Record<string, string>) {
    try {
      await setRef.mutateAsync({ column, mapping: extra });
      toast.success(column ? `Using “${column}” as reference labels.` : "Reference labels removed.");
      setMapping({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the reference column.");
    }
  }

  return (
    <Panel>
      <PanelHeader>
        <PanelTitle className="flex items-center gap-2">
          <Tag className="h-3.5 w-3.5 text-muted-foreground" /> Reference labels
        </PanelTitle>
        {referenceColumn && evaluation && (
          <Badge tone={evaluation.summary.withReference === evaluation.summary.rows ? "success" : "warning"}>
            {evaluation.summary.withReference.toLocaleString()} / {evaluation.summary.rows.toLocaleString()} rows matched
          </Badge>
        )}
      </PanelHeader>
      <PanelBody className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          A column with known-correct answers. It&apos;s used only for scoring and simulated review, never sent to a model, and can&apos;t be one of the
          column&apos;s source columns.
        </p>
        <Select value={referenceColumn ?? NONE} onValueChange={(v) => save(v === NONE ? null : v)}>
          <SelectTrigger className="w-full sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No reference column</SelectItem>
            {candidates.map((c) => (
              <SelectItem key={c.id} value={c.name}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {referenceColumn && unmatched.length > 0 && (
          <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning-muted/40 p-3">
            <p className="text-xs">
              <span className="font-semibold">{unmatched.length} reference value{unmatched.length === 1 ? "" : "s"} don&apos;t match an option.</span> Map
              them, or those rows are left out of scoring.
            </p>
            <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
              {unmatched.map((u) => (
                <div key={u.value} className="flex items-center gap-2 text-xs">
                  <code className="min-w-0 flex-1 truncate font-mono" title={u.value}>
                    {u.value}
                  </code>
                  <span className="text-muted-foreground">{u.count}×</span>
                  <Select value={mapping[u.value] ?? NONE} onValueChange={(v) => setMapping((m) => ({ ...m, [u.value]: v }))}>
                    <SelectTrigger className="h-7 w-44 text-xs">
                      <SelectValue placeholder="Map to…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Leave out</SelectItem>
                      {labels.map((l) => (
                        <SelectItem key={l} value={l}>
                          {l}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={!Object.values(mapping).some((v) => v !== NONE)}
                loading={setRef.isPending}
                onClick={() => save(referenceColumn, Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== NONE)))}
              >
                Save mapping
              </Button>
            </div>
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}

export function AnnotatorsCard({ smartColumn }: { smartColumn: WorkbenchSmartColumnDto }) {
  const { data } = useComparisonRuns(smartColumn.id);
  const { data: models } = useModels();
  const start = useStartComparison(smartColumn.id);
  const remove = useDeleteComparison(smartColumn.id);
  const confirm = useConfirm();
  const [pick, setPick] = React.useState<string>("");
  const version = smartColumn.activeVersion!;
  const runs = data?.runs ?? [];
  const taken = new Set([`${version.modelProvider}:${version.modelIdentifier}`, ...runs.map((r) => `${r.modelProvider}:${r.modelIdentifier}`)]);

  async function add() {
    const [provider, id] = pick.split(":") as [ModelProviderId, string];
    try {
      await start.mutateAsync({ modelProvider: provider, modelIdentifier: id });
      toast.success(`Running ${modelDisplayName(provider, id)} on every row in the background.`);
      setPick("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't start the comparison.");
    }
  }

  async function resume(r: (typeof runs)[number]) {
    try {
      await start.mutateAsync({ modelProvider: r.modelProvider as ModelProviderId, modelIdentifier: r.modelIdentifier });
      toast.success(`Resuming ${r.modelName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't resume.");
    }
  }

  async function del(r: (typeof runs)[number]) {
    const ok = await confirm({
      title: `Delete the ${r.modelName} comparison?`,
      description: `Its ${r.succeeded.toLocaleString()} answers are deleted. Experiments that already used them keep their results.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    try {
      await remove.mutateAsync(r.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't delete.");
    }
  }

  return (
    <Panel>
      <PanelHeader>
        <PanelTitle className="flex items-center gap-2">
          <GitCompare className="h-3.5 w-3.5 text-muted-foreground" /> Annotators
        </PanelTitle>
        <span className="text-xs text-muted-foreground">v{version.versionNumber}</span>
      </PanelHeader>
      <PanelBody className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          The same question, labels and rows, answered by other models. Disagreement between them is evidence for review, and each can be scored on its
          own.
        </p>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          <li className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
            <span className="font-medium">{modelDisplayName(version.modelProvider, version.modelIdentifier)}</span>
            <Badge tone="primary">column&apos;s model</Badge>
          </li>
          {runs.map((r) => {
            const active = r.latestJob && isJobActive(r.latestJob.status);
            const done = r.succeeded + r.failed;
            return (
              <li key={r.id} className="flex flex-col gap-1.5 px-3 py-2.5 text-sm">
                <div className="flex items-center gap-3">
                  <GitCompare className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="font-medium">{r.modelName}</span>
                  {r.agreement !== null && (
                    <span className="font-mono text-[11px] text-muted-foreground">agrees {Math.round(r.agreement * 100)}% on {r.compared.toLocaleString()}</span>
                  )}
                  <span className="ml-auto flex items-center gap-1">
                    {!active && (r.failed > 0 || done < r.totalRows) && (
                      <Button size="sm" variant="ghost" onClick={() => resume(r)} loading={start.isPending}>
                        {r.failed > 0 ? `Retry ${r.failed} failed` : "Resume"}
                      </Button>
                    )}
                    <Button size="icon-sm" variant="ghost" onClick={() => del(r)} disabled={Boolean(active)} aria-label={`Delete ${r.modelName} comparison`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                </div>
                {(active || done < r.totalRows) && (
                  <div className="flex items-center gap-2 pl-7">
                    <ProgressBar
                      value={active && r.latestJob ? r.latestJob.completedItems + r.latestJob.failedItems : done}
                      max={Math.max(1, active && r.latestJob ? r.latestJob.totalItems : r.totalRows)}
                      className="flex-1"
                    />
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {active ? "running" : `${done.toLocaleString()}/${r.totalRows.toLocaleString()}`}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={pick} onValueChange={setPick}>
            <SelectTrigger className="min-w-0 flex-1 sm:max-w-72">
              <SelectValue placeholder="Add a model to compare…" />
            </SelectTrigger>
            <SelectContent>
              {(models?.providers ?? []).map((p) => (
                <SelectGroup key={p.id}>
                  <p className="px-2 pb-1 pt-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{p.name}</p>
                  {p.models.map((m) => {
                    const key = `${m.provider}:${m.id}`;
                    return (
                      <SelectItem key={key} value={key} disabled={!m.available || taken.has(key)}>
                        {m.name} {m.variant}
                        {taken.has(key) ? " · added" : !m.available ? " · not connected" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="ai" disabled={!pick} onClick={add} loading={start.isPending}>
            <Plus className="h-3.5 w-3.5" /> Run on all rows
          </Button>
        </div>
      </PanelBody>
    </Panel>
  );
}

export function EmbeddingsCard({ datasetId, sourceColumns }: { datasetId: string; sourceColumns: string[] }) {
  const { data } = useEmbeddings(datasetId);
  const compute = useComputeEmbeddings(datasetId);
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle className="flex items-center gap-2">
          <Boxes className="h-3.5 w-3.5 text-muted-foreground" /> Embeddings
        </PanelTitle>
      </PanelHeader>
      <PanelBody className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">Sentence vectors of each row&apos;s source text, for the diversity-aware strategies. Computed locally.</p>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {ENCODERS.map((e) => {
            const key = embeddingKey(e.id, sourceColumns);
            const space = data?.spaces.find((s) => s.key === key);
            const job = data?.active.find((j) => j.payload && embeddingKey(j.payload.encoder, j.payload.sourceColumns) === key);
            const ready = space && data && space.count >= data.rowCount;
            return (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{e.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{e.description}</p>
                </div>
                {ready ? (
                  <Badge tone="success">{space.count.toLocaleString()} rows</Badge>
                ) : job ? (
                  <span className="flex w-32 items-center gap-2">
                    <ProgressBar value={job.completedItems} max={Math.max(1, job.totalItems)} className="flex-1" />
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={compute.isPending && compute.variables?.encoder === e.id}
                    onClick={() =>
                      compute.mutateAsync({ encoder: e.id, sourceColumns }).catch((err) => toast.error(err instanceof Error ? err.message : "Couldn't start."))
                    }
                  >
                    {space ? `Finish (${space.count}/${data?.rowCount})` : "Compute"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </PanelBody>
    </Panel>
  );
}
