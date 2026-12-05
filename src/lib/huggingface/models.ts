import { ApiError } from "@/lib/api/respond";
import { SYSTEM_ONE_TAG, type HubRuntime } from "@/lib/decision-models/catalog";

/** System One models on the Hugging Face Hub, read from the public model
 * API (huggingface.co/api/models). Only repos tagged `system-one` are ever
 * returned or accepted: that tag is what separates a System One decision
 * model from the millions of other repos on the Hub.
 *
 * Set HF_TOKEN to raise the Hub's anonymous rate limit or to see gated and
 * private repos your account can access. */

const HUB = "https://huggingface.co";

/** Model families we recognise from Hub tags, most specific first. Only
 * used for display and to pick a runtime; the `system-one` tag is the gate. */
const FAMILY_TAGS = ["laya", "kev", "drex", "decima", "onejev", "openjev", "d1", "jev"] as const;

export interface HubApiModel {
  id: string;
  tags?: string[];
  library_name?: string;
  pipeline_tag?: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean | string;
  private?: boolean;
  disabled?: boolean;
  /** Repo files; present on single-model reads and on `full=true` lists. */
  siblings?: { rfilename: string }[];
}

export interface HubModelInfo {
  repoId: string;
  family: string | null;
  runtime: HubRuntime;
  pipelineTag: string | null;
  libraryName: string | null;
  tags: string[];
  downloads: number;
  likes: number;
  lastModified: string | null;
  gated: boolean;
}

/** Accepts "owner/name" or a pasted huggingface.co URL. */
export function parseRepoId(input: string): string {
  const trimmed = input
    .trim()
    .replace(/^https?:\/\/(www\.)?huggingface\.co\//, "")
    .replace(/\/(tree|blob|resolve)\/.*$/, "")
    .replace(/\/+$/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(trimmed) || trimmed.includes("..")) {
    throw new ApiError(422, "Enter a model id like convaiinnovations/laya-multilingual.");
  }
  return trimmed;
}

export function isSystemOne(model: Pick<HubApiModel, "tags">): boolean {
  return (model.tags ?? []).some((t) => t.toLowerCase() === SYSTEM_ONE_TAG);
}

export function detectFamily(model: Pick<HubApiModel, "tags" | "library_name">): string | null {
  const tags = new Set((model.tags ?? []).map((t) => t.toLowerCase()));
  if (model.library_name?.toLowerCase() === "laya") return "laya";
  return FAMILY_TAGS.find((f) => tags.has(f)) ?? null;
}

/** Laya checkpoints load by Hub id inside laya-serve, so they need no server
 * of their own. laya-serve only loads the PyTorch layout (model.safetensors
 * + rl_agent_config.json at the repo root); ONNX and GGUF conversions that
 * carry the `laya` tag run elsewhere, so they get an endpoint like everything
 * else. */
export function detectRuntime(model: Pick<HubApiModel, "tags" | "library_name" | "siblings">): HubRuntime {
  if (detectFamily(model) !== "laya") return "endpoint";
  if (model.siblings) {
    // GGUF and ONNX conversions often ship rl_agent_config.json too, so the
    // PyTorch weights are what decides.
    const files = new Set(model.siblings.map((s) => s.rfilename));
    return files.has("rl_agent_config.json") && files.has("model.safetensors") ? "laya" : "endpoint";
  }
  const tags = new Set((model.tags ?? []).map((t) => t.toLowerCase()));
  return tags.has("safetensors") && !tags.has("gguf") ? "laya" : "endpoint";
}

/** Hub tags worth showing: drops the bookkeeping ones (license:, region:,
 * base_model:, arxiv:, …) and the tag every result shares. */
export function displayTags(tags: string[] | undefined): string[] {
  return (tags ?? []).filter((t) => !t.includes(":") && t.toLowerCase() !== SYSTEM_ONE_TAG && t !== "safetensors").slice(0, 8);
}

function toInfo(m: HubApiModel): HubModelInfo {
  return {
    repoId: m.id,
    family: detectFamily(m),
    runtime: detectRuntime(m),
    pipelineTag: m.pipeline_tag ?? null,
    libraryName: m.library_name ?? null,
    tags: displayTags(m.tags),
    downloads: m.downloads ?? 0,
    likes: m.likes ?? 0,
    lastModified: m.lastModified ?? null,
    gated: Boolean(m.gated),
  };
}

async function hubGet<T>(path: string): Promise<{ status: number; body: T | null }> {
  const token = process.env.HF_TOKEN?.trim();
  let res: Response;
  try {
    res = await fetch(`${HUB}${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(502, "Couldn't reach huggingface.co.");
  }
  if (res.status === 429) throw new ApiError(429, "Hugging Face is rate-limiting this server. Wait a minute, or set HF_TOKEN.");
  const body = res.ok ? ((await res.json().catch(() => null)) as T | null) : null;
  return { status: res.status, body };
}

/** System One models on the Hub, most downloaded first. */
export async function searchSystemOneModels(query: string, limit = 30): Promise<HubModelInfo[]> {
  const params = new URLSearchParams({ filter: SYSTEM_ONE_TAG, sort: "downloads", direction: "-1", limit: String(limit), full: "true" });
  const q = query.trim();
  if (q) params.set("search", q);
  const { status, body } = await hubGet<HubApiModel[]>(`/api/models?${params}`);
  if (!body) throw new ApiError(502, `Hugging Face returned HTTP ${status}.`);
  // The filter already applies server-side; checking again keeps the gate
  // in our code rather than in a query parameter.
  return body.filter((m) => isSystemOne(m) && !m.disabled).map(toInfo);
}

/** One repo's metadata. Throws 422 unless it is a System One model. */
export async function getSystemOneModel(repoId: string): Promise<HubModelInfo> {
  const id = parseRepoId(repoId);
  const { status, body } = await hubGet<HubApiModel>(`/api/models/${id}`);
  if (status === 401 || status === 404 || !body) {
    throw new ApiError(404, `No public model named ${id} on Hugging Face.${status === 401 ? " If it's private or gated, set HF_TOKEN." : ""}`);
  }
  if (body.disabled) throw new ApiError(422, `${id} has been disabled on Hugging Face.`);
  if (!isSystemOne(body)) {
    throw new ApiError(
      422,
      `${body.id} isn't a System One model: it doesn't carry the “${SYSTEM_ONE_TAG}” tag on Hugging Face. Only System One models (Laya, d1, drex, …) can be added.`,
    );
  }
  return toInfo(body);
}
