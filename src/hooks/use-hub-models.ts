import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import type { HubModelDto, HubSearchResult } from "@/lib/decision-models/catalog";

/** System One models added from the Hugging Face Hub. */
export function useHubModels() {
  return useQuery({
    queryKey: ["hub-models"],
    queryFn: () => apiGet<{ models: HubModelDto[] }>("/api/hub-models"),
  });
}

/** Hub search, limited server-side to repos tagged `system-one`. */
export function useHubModelSearch(query: string, enabled = true) {
  return useQuery({
    queryKey: ["hub-models", "search", query],
    queryFn: () => apiGet<{ results: HubSearchResult[] }>(`/api/hub-models/search?q=${encodeURIComponent(query)}`),
    enabled,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useHubModelStatus(id: string) {
  return useQuery({
    queryKey: ["hub-models", "status", id],
    queryFn: () => apiGet<{ status: { ok: boolean; message: string } }>(`/api/hub-models/${id}`).then((r) => r.status),
    staleTime: Infinity,
    retry: false,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["hub-models"] });
    // The model picker lists added models.
    qc.invalidateQueries({ queryKey: ["models"] });
  };
}

export function useAddHubModel() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (data: { repoId: string; baseUrl?: string; apiKey?: string }) => apiPost<{ model: HubModelDto }>("/api/hub-models", data),
    onSuccess: invalidate,
  });
}

export function useUpdateHubModel() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; baseUrl?: string; apiKey?: string | null }) => apiPatch<{ model: HubModelDto }>(`/api/hub-models/${id}`, data),
    onSuccess: invalidate,
  });
}

export function useRemoveHubModel() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ ok: true }>(`/api/hub-models/${id}`),
    onSuccess: invalidate,
  });
}
