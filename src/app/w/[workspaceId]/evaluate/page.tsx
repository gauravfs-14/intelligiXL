"use client";

import * as React from "react";
import { use } from "react";
import { useSearchParams } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { useDatasetContext } from "@/components/workspace/dataset-context";
import { useWorkbench } from "@/hooks/use-datasets";
import { useEvaluation, useExperiments } from "@/hooks/use-research";
import { PageHeader } from "@/components/workspace/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, ErrorState, Skeleton, TableSkeleton } from "@/components/ui/states";
import { AnnotatorsCard, EmbeddingsCard, ReferenceCard } from "@/components/evaluate/setup";
import { QualitySection } from "@/components/evaluate/quality";
import { ExperimentForm, ExperimentList, ExperimentResultsView } from "@/components/evaluate/experiments";

export default function EvaluatePage({ params }: PageProps<"/w/[workspaceId]/evaluate">) {
  const { workspaceId } = use(params);
  const searchParams = useSearchParams();
  const { datasetId } = useDatasetContext();
  const { data: workbench, isLoading, isError, refetch } = useWorkbench(datasetId ?? undefined);
  const smartColumns = React.useMemo(() => workbench?.smartColumns.filter((sc) => sc.activeVersion) ?? [], [workbench]);
  const [smartColumnId, setSmartColumnId] = React.useState<string | null>(searchParams.get("sc"));
  React.useEffect(() => {
    if ((!smartColumnId || !smartColumns.some((s) => s.id === smartColumnId)) && smartColumns.length) setSmartColumnId(smartColumns[0].id);
  }, [smartColumnId, smartColumns]);
  const current = smartColumns.find((s) => s.id === smartColumnId) ?? null;
  const evaluation = useEvaluation(current?.id);
  const { data: experimentsData } = useExperiments(workspaceId, current?.id);
  const [tab, setTab] = React.useState("setup");
  const [experimentId, setExperimentId] = React.useState<string | null>(null);
  React.useEffect(() => setExperimentId(null), [smartColumnId]);
  const shownExperiment = experimentId ?? experimentsData?.experiments[0]?.id ?? null;
  const hasReference = Boolean(current?.referenceColumn);

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col gap-6 overflow-y-auto px-6 py-10 md:px-8">
      <PageHeader
        eyebrow="Evaluation Lab"
        title="Evaluate"
        description="Score every model against known answers, compare models on the same rows, and test which review strategy finds the most annotation errors per review."
        actions={
          smartColumns.length > 0 ? (
            <Select value={smartColumnId ?? ""} onValueChange={setSmartColumnId}>
              <SelectTrigger className="w-56">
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
          ) : undefined
        }
      />

      {isLoading && <TableSkeleton />}
      {isError && <ErrorState onRetry={() => refetch()} />}
      {!isLoading && !isError && (!datasetId || !workbench) && (
        <EmptyState icon={FlaskConical} title="No dataset selected" description="Pick or upload a dataset first. Import from Hugging Face to start from a labeled benchmark." />
      )}
      {!isLoading && !isError && workbench && smartColumns.length === 0 && (
        <EmptyState icon={FlaskConical} title="No Smart Columns yet" description="Create and generate a Smart Column on the Data tab, then come back to evaluate it." />
      )}

      {workbench && current && (
        <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-5">
          <TabsList>
            <TabsTrigger value="setup">Setup &amp; quality</TabsTrigger>
            <TabsTrigger value="experiments">
              Review experiments{experimentsData?.experiments.length ? ` (${experimentsData.experiments.length})` : ""}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="setup" className="flex flex-col gap-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <ReferenceCard smartColumn={current} referenceColumn={current.referenceColumn} columns={workbench.dataset.columns} evaluation={evaluation.data} />
              <EmbeddingsCard datasetId={current.datasetId} sourceColumns={current.activeVersion!.sourceColumns} />
            </div>
            <AnnotatorsCard smartColumn={current} />
            {hasReference && (evaluation.isLoading ? <Skeleton className="h-64" /> : evaluation.data && <QualitySection evaluation={evaluation.data} />)}
          </TabsContent>

          <TabsContent value="experiments" className="flex flex-col gap-4">
            {!hasReference ? (
              <EmptyState icon={FlaskConical} title="Set a reference column first" description="Simulated review needs known-correct answers to score against. Pick one on the Setup tab." />
            ) : (
              <>
                {evaluation.data && <ExperimentForm workspaceId={workspaceId} smartColumn={current} evaluation={evaluation.data} onCreated={setExperimentId} />}
                <ExperimentList workspaceId={workspaceId} smartColumnId={current.id} selected={shownExperiment} onSelect={setExperimentId} />
                {shownExperiment && <ExperimentResultsView experimentId={shownExperiment} />}
              </>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
