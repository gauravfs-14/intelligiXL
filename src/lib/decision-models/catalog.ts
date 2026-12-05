/** Client-safe model catalog + per-run settings contract. No SDK/server
 * imports here — the Smart Column Builder, the grid and the server-side
 * decision models all read the same definitions, so a model or a default
 * can't drift between what the UI offers and what the worker runs. */

export type ModelProviderId = "typesafe" | "laya" | "kev" | "huggingface";

export const MODEL_PROVIDER_IDS: ModelProviderId[] = ["typesafe", "laya", "kev", "huggingface"];

/** Provider for System One models added from the Hugging Face Hub. Their
 * `modelIdentifier` is the Hub repo id, e.g. "2nugu/laya-ko". */
export const HUB_PROVIDER = "huggingface" as const;

/** The Hub tag a repo must carry to be added. It's how System One models
 * (Laya, d1, drex, …) are marked on huggingface.co, and the only gate:
 * anything without it is refused, however it's named. */
export const SYSTEM_ONE_TAG = "system-one";

/** How a Hub model is served. "laya": the configured laya-serve, once its
 * operator registers the repo in LAYA_EXTRA_MODELS under `layaCheckpointName`.
 * "endpoint": a server of its own that speaks POST /v1/systemone (e.g.
 * `kev.serve --run <repo>`), at a URL saved with the model. */
export type HubRuntime = "laya" | "endpoint";

/** The name a Laya fine-tune is registered under on laya-serve. laya-serve
 * only serves third-party repos listed in LAYA_EXTRA_MODELS, and its names
 * allow lowercase letters, digits, ".", "_" and "-" only, so the repo id is
 * mapped deterministically: "TextCortex/laya-cybersec" ->
 * "textcortex--laya-cybersec". */
export function layaCheckpointName(repoId: string): string {
  return repoId
    .toLowerCase()
    .replace("/", "--")
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/^[^a-z0-9]+/, "");
}

/** The LAYA_EXTRA_MODELS entry that registers a Laya fine-tune on laya-serve. */
export function layaExtraModelsEntry(repoId: string): string {
  return `"${layaCheckpointName(repoId)}": "${repoId}"`;
}

/** A Hub model as the browser sees it (GET /api/hub-models). Never carries
 * the API key, only whether one is saved. */
export interface HubModelDto {
  id: string;
  repoId: string;
  runtime: HubRuntime;
  baseUrl: string | null;
  hasApiKey: boolean;
  family: string | null;
  pipelineTag: string | null;
  tags: string[];
  createdAt: string;
  /** Laya fine-tunes only: the name to register in LAYA_EXTRA_MODELS. */
  layaName: string | null;
}

/** A search hit from the Hub, already filtered to `system-one`. */
export interface HubSearchResult {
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
  /** Already added to this IntelligiXL. */
  added: boolean;
}

/** "2nugu/laya-ko" -> "laya-ko". */
export function hubModelShortName(repoId: string): string {
  return repoId.split("/").pop() || repoId;
}

export interface ModelOption {
  /** Sent as `SmartColumnVersion.modelIdentifier`. */
  id: string;
  provider: ModelProviderId;
  /** Short display name, e.g. "Jev". */
  name: string;
  /** Version/variant chip, e.g. "latest", "1.13.0". */
  variant: string;
  description: string;
  tags: string[];
  recommended?: boolean;
  /** Filled in server-side by GET /api/models. */
  available: boolean;
  unavailableReason?: string;
}

export interface ModelProviderInfo {
  id: ModelProviderId;
  name: string;
  tagline: string;
  models: ModelOption[];
  available: boolean;
  unavailableReason?: string;
}

export const DEFAULT_MODEL_PROVIDER: ModelProviderId = "typesafe";
export const DEFAULT_MODEL_IDENTIFIER = "jev-latest";

/** Static Jev catalog (docs.typesafe.ai/models). Aliases move when a new
 * release ships; the pinned ID is for users who have tuned thresholds. */
export const JEV_MODELS: Omit<ModelOption, "available" | "unavailableReason">[] = [
  {
    id: "jev-latest",
    provider: "typesafe",
    name: "Jev",
    variant: "latest",
    description: "TypeSafe's flagship System One model. Returns a label and probabilities for each row.",
    tags: ["Hosted", "Fast"],
    recommended: true,
  },
  {
    id: "jev-preview",
    provider: "typesafe",
    name: "Jev",
    variant: "preview",
    description: "The newest build, official or not. Moves ahead of latest when a preview ships.",
    tags: ["Bleeding edge"],
  },
  {
    id: "jev-1.13.0",
    provider: "typesafe",
    name: "Jev",
    variant: "1.13.0",
    description: "Pinned version. Answers won't shift under you when a new release lands, so it's good for reproducible studies.",
    tags: ["Pinned", "Reproducible"],
  },
];

/** Laya checkpoints (huggingface.co/convaiinnovations). `serverModel` is
 * what laya-serve's `model` field expects; "auto" lets its router pick by
 * language/script. */
export const LAYA_MODELS: (Omit<ModelOption, "available" | "unavailableReason"> & { serverModel: string })[] = [
  {
    id: "laya-auto",
    provider: "laya",
    name: "Laya",
    variant: "auto",
    serverModel: "convaiinnovations/laya",
    description: "Laya's router picks the English or multilingual checkpoint per row, based on the text's language.",
    tags: ["Open weights", "100+ languages"],
    recommended: true,
  },
  {
    id: "laya-english",
    provider: "laya",
    name: "Laya",
    variant: "english",
    serverModel: "english",
    description: "ModernBERT-large, 421M params, 512-token context. The most accurate choice for English-only data.",
    tags: ["Open weights", "English"],
  },
  {
    id: "laya-multilingual",
    provider: "laya",
    name: "Laya",
    variant: "multilingual",
    serverModel: "multilingual",
    description: "mmBERT-base, 322M params. Twice as fast and handles long documents, in 100+ languages.",
    tags: ["Open weights", "Fast"],
  },
  {
    id: "laya-typed-decisions",
    provider: "laya",
    name: "Laya",
    variant: "typed-decisions",
    serverModel: "typed-decisions",
    description: "Fine-tuned on typed-decision workflows such as triage, routing and moderation.",
    tags: ["Open weights", "Fine-tuned"],
  },
];

/** Kev checkpoints (github.com/jaredpalmer/kev). One `kev.serve` process
 * holds one checkpoint and ignores the request's `model` field, so each size
 * has its own server URL; comparing sizes means running several servers.
 * `settingKey` is that URL's setting / environment variable. */
export const KEV_MODELS: (Omit<ModelOption, "available" | "unavailableReason"> & {
  settingKey: "KEV_0_8B_BASE_URL" | "KEV_4B_BASE_URL" | "KEV_9B_BASE_URL" | "KEV_27B_BASE_URL";
  /** What the server's /v1/models reports as `run` for this checkpoint. */
  run: string;
  defaultPort: number;
})[] = [
  {
    id: "kev-0.8b",
    provider: "kev",
    name: "Kev",
    variant: "0.8B",
    settingKey: "KEV_0_8B_BASE_URL",
    run: "jaredpalmer/kev-0.8b",
    defaultPort: 8009,
    description: "Qwen3.5-0.8B with a Kev pointer head. Runs on any Apple Silicon Mac. The fastest and least accurate Kev.",
    tags: ["Open weights", "Laptop"],
    recommended: true,
  },
  {
    id: "kev-4b",
    provider: "kev",
    name: "Kev",
    variant: "4B",
    settingKey: "KEV_4B_BASE_URL",
    run: "jaredpalmer/kev-4b",
    defaultPort: 8010,
    description: "Qwen3.5-4B base. Within four points of Jev on unseen sources. Needs a 32 GB Mac or an L40S/H100.",
    tags: ["Open weights", "Balanced"],
  },
  {
    id: "kev-9b",
    provider: "kev",
    name: "Kev",
    variant: "9B",
    settingKey: "KEV_9B_BASE_URL",
    run: "jaredpalmer/kev-9b",
    defaultPort: 8011,
    description: "Qwen3.5-9B base. Slightly ahead of 4B on unseen sources, same hardware class.",
    tags: ["Open weights"],
  },
  {
    id: "kev-27b",
    provider: "kev",
    name: "Kev",
    variant: "27B",
    settingKey: "KEV_27B_BASE_URL",
    run: "jaredpalmer/kev-27b",
    defaultPort: 8012,
    description: "Qwen3.8-27B post-trained base. The most accurate Kev, close to Jev. Needs an 80 GB GPU.",
    tags: ["Open weights", "Most accurate"],
  },
];

export type LowConfidenceAction = "flag" | "none";

/** Per-version run settings, persisted on `SmartColumnVersion.settings`.
 * Every field has a default so older versions (settings = null) behave
 * exactly as they did before these knobs existed. */
export interface SmartColumnSettings {
  /** Predictions below this confidence are flagged for review. */
  confidenceThreshold: number;
  lowConfidenceAction: LowConfidenceAction;
  /** Parallel provider requests during a full generation run. */
  concurrency: number;
  /** Per-attempt request timeout. */
  timeoutMs: number;
  /** Retries after the initial attempt on retryable failures. */
  maxRetries: number;
}

export const DEFAULT_SMART_COLUMN_SETTINGS: SmartColumnSettings = {
  confidenceThreshold: 0.8,
  lowConfidenceAction: "flag",
  concurrency: 6,
  timeoutMs: 10_000,
  maxRetries: 2,
};

export const SETTINGS_LIMITS = {
  confidenceThreshold: { min: 0.5, max: 0.99, step: 0.01 },
  concurrency: { min: 1, max: 16, step: 1 },
  timeoutMs: { min: 2_000, max: 60_000, step: 1_000 },
  maxRetries: { min: 0, max: 5, step: 1 },
} as const;

/** Merges a stored (possibly partial / null) settings blob over defaults. */
export function resolveSettings(raw: unknown): SmartColumnSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<SmartColumnSettings>;
  return { ...DEFAULT_SMART_COLUMN_SETTINGS, ...s };
}

/** True when a prediction should be surfaced as low-confidence under the
 * column's settings. Used by the grid, export and the worker's run log. */
export function isLowConfidence(confidence: number | null | undefined, settings: SmartColumnSettings): boolean {
  if (settings.lowConfidenceAction === "none") return false;
  return confidence !== null && confidence !== undefined && confidence < settings.confidenceThreshold;
}

const ALL_MODELS = [...JEV_MODELS, ...LAYA_MODELS, ...KEV_MODELS];

export function modelDisplayName(provider: string, identifier: string): string {
  // Hub repo ids are already readable and unique; keep the owner so two
  // forks of the same model can be told apart.
  if (provider === HUB_PROVIDER) return identifier;
  const known = ALL_MODELS.find((m) => m.id === identifier);
  return known ? `${known.name} ${known.variant}` : identifier;
}

/** Stable key for a (provider, model) pair, e.g. "kev:kev-0.8b". */
export function modelKey(provider: string, identifier: string): string {
  return `${provider}:${identifier}`;
}

/** Built-in catalog models only. Hub models live in the database; use
 * `isUsableModel` (decision-models/hub.ts) on the server to include them. */
export function isKnownModel(provider: string, identifier: string): boolean {
  return ALL_MODELS.some((m) => m.provider === provider && m.id === identifier);
}
