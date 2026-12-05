import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api-client";
import type { ModelProviderId } from "@/lib/decision-models/catalog";
import type { EncoderId, EncoderInfo } from "@/lib/embeddings/encoders";
import type { EvaluationSummary } from "@/lib/evaluation/summary";
import type { ExperimentConfig, ExperimentDto } from "@/lib/evaluation/types";
import type { AnnotatorInfo } from "@/lib/review-selection/load";
import type { ReviewPlanDto } from "@/lib/review-plans/types";
import type { StrategyId, StrategyParams } from "@/lib/review-selection";
import type { JobDto } from "@/types/api";
import { isJobActive } from "./use-job";

// --- Comparison runs ---------------------------------------------------------

export interface ComparisonRunDto {
  id: string;
  modelProvider: string;
  modelIdentifier: string;
  modelName: string;
  createdAt: string;
  succeeded: number;
  failed: number;
  totalRows: number;
  /** Top-label agreement with the column's own model. */
  agreement: number | null;
  compared: number;
  latestJob: JobDto | null;
}

export function useComparisonRuns(smartColumnId: string | null | undefined) {
  return useQuery({
    queryKey: ["comparisons", smartColumnId],
    queryFn: () => apiGet<{ runs: ComparisonRunDto[] }>(`/api/smart-columns/${smartColumnId}/comparisons`),
    enabled: Boolean(smartColumnId),
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.latestJob && isJobActive(r.latestJob.status)) ? 2000 : false),
  });
}

function invalidateResearch(qc: ReturnType<typeof useQueryClient>, smartColumnId: string) {
  qc.invalidateQueries({ queryKey: ["comparisons", smartColumnId] });
  qc.invalidateQueries({ queryKey: ["evaluation", smartColumnId] });
  qc.invalidateQueries({ queryKey: ["jobs"] });
}

export function useStartComparison(smartColumnId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: { modelProvider: ModelProviderId; modelIdentifier: string }) =>
      apiPost<{ job: JobDto }>(`/api/smart-columns/${smartColumnId}/comparisons`, model),
    onSuccess: () => invalidateResearch(qc, smartColumnId),
  });
}

export function useDeleteComparison(smartColumnId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => apiDelete<{ ok: true }>(`/api/comparison-runs/${runId}`),
    onSuccess: () => invalidateResearch(qc, smartColumnId),
  });
}

// --- Reference labels and evaluation -----------------------------------------

export function useSetReference(smartColumnId: string, datasetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { column: string | null; mapping?: Record<string, string> }) =>
      apiPut<{ smartColumn: { referenceColumn: string | null } }>(`/api/smart-columns/${smartColumnId}/reference`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["evaluation", smartColumnId] });
      qc.invalidateQueries({ queryKey: ["workbench", datasetId], exact: false });
    },
  });
}

export interface EvaluationResponse {
  summary: EvaluationSummary;
  version: { id: string; versionNumber: number; modelProvider: string; modelIdentifier: string; sourceColumns: string[] };
  annotators: AnnotatorInfo[];
}

export function useEvaluation(smartColumnId: string | null | undefined) {
  return useQuery({
    queryKey: ["evaluation", smartColumnId],
    queryFn: () => apiGet<EvaluationResponse>(`/api/smart-columns/${smartColumnId}/evaluation`),
    enabled: Boolean(smartColumnId),
  });
}

// --- Embeddings ---------------------------------------------------------------

export interface EmbeddingsStatus {
  rowCount: number;
  spaces: { key: string; encoder: string; sourceColumns: string[]; count: number }[];
  active: { id: string; payload: { encoder: EncoderId; sourceColumns: string[] } | null; status: string; completedItems: number; totalItems: number }[];
  encoders: EncoderInfo[];
}

export function useEmbeddings(datasetId: string | null | undefined) {
  return useQuery({
    queryKey: ["embeddings", datasetId],
    queryFn: () => apiGet<EmbeddingsStatus>(`/api/datasets/${datasetId}/embeddings`),
    enabled: Boolean(datasetId),
    refetchInterval: (q) => (q.state.data?.active.length ? 1500 : false),
  });
}

export function useComputeEmbeddings(datasetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { encoder: EncoderId; sourceColumns: string[] }) => apiPost<{ job: JobDto }>(`/api/datasets/${datasetId}/embeddings`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["embeddings", datasetId] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });
}

// --- Review plans -------------------------------------------------------------

export interface CreatePlanInput {
  strategy: StrategyId;
  budget: number;
  seed?: number;
  params?: StrategyParams;
  peerRunIds?: string[];
  encoder?: EncoderId | null;
  excludeReviewed?: boolean;
  save?: boolean;
}

export function useReviewPlans(smartColumnId: string | null | undefined) {
  return useQuery({
    queryKey: ["review-plans", smartColumnId],
    queryFn: () => apiGet<{ plans: ReviewPlanDto[] }>(`/api/smart-columns/${smartColumnId}/review-plans`),
    enabled: Boolean(smartColumnId),
  });
}

export function useCreateReviewPlan(smartColumnId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePlanInput) => apiPost<{ plan: ReviewPlanDto; warning?: string | null }>(`/api/smart-columns/${smartColumnId}/review-plans`, body),
    onSuccess: (_d, vars) => {
      if (vars.save !== false) qc.invalidateQueries({ queryKey: ["review-plans", smartColumnId] });
    },
  });
}

export function useDeleteReviewPlan(smartColumnId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => apiDelete<{ ok: true }>(`/api/review-plans/${planId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["review-plans", smartColumnId] }),
  });
}

// --- Experiments --------------------------------------------------------------

export interface ExperimentListItem extends Omit<ExperimentDto, "results"> {
  smartColumn: { name: string; dataset: { id: string; filename: string } };
}

export function useExperiments(workspaceId: string, smartColumnId?: string | null) {
  return useQuery({
    queryKey: ["experiments", workspaceId, smartColumnId ?? null],
    queryFn: () => {
      const q = new URLSearchParams({ workspaceId });
      if (smartColumnId) q.set("smartColumnId", smartColumnId);
      return apiGet<{ experiments: ExperimentListItem[] }>(`/api/experiments?${q}`);
    },
    refetchInterval: (q) => (q.state.data?.experiments.some((e) => e.status === "QUEUED" || e.status === "RUNNING") ? 1500 : false),
  });
}

export function useExperiment(id: string | null | undefined) {
  return useQuery({
    queryKey: ["experiment", id],
    queryFn: () =>
      apiGet<{ experiment: ExperimentDto & { smartColumn: { name: string; type: string; dataset: { id: string; filename: string } } } }>(`/api/experiments/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const s = q.state.data?.experiment.status;
      return s === "QUEUED" || s === "RUNNING" ? 1500 : false;
    },
  });
}

export function useCreateExperiment(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { smartColumnId: string; name: string; config: ExperimentConfig }) =>
      apiPost<{ experiment: { id: string } }>("/api/experiments", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["experiments", workspaceId], exact: false });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });
}

export function useDeleteExperiment(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ ok: true }>(`/api/experiments/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["experiments", workspaceId], exact: false }),
  });
}

// --- Hugging Face -------------------------------------------------------------

export interface HubSplit {
  config: string;
  split: string;
  rows: number;
  features: { name: string; type: string; classNames?: string[] }[];
}

export function useHubInspect(dataset: string | null) {
  return useQuery({
    queryKey: ["hf-inspect", dataset],
    queryFn: () => apiGet<{ splits: HubSplit[] }>(`/api/imports/huggingface?dataset=${encodeURIComponent(dataset!)}`),
    enabled: Boolean(dataset),
    retry: false,
    staleTime: 5 * 60_000,
  });
}
