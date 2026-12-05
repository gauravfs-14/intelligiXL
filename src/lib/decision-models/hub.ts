import { TypeSafeClient } from "@typesafe-ai/sdk";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api/respond";
import { decrypt } from "@/lib/settings/crypto";
import { HUB_PROVIDER, isKnownModel, layaCheckpointName, type HubModelDto, type HubRuntime } from "./catalog";
import { getLayaConfig } from "./laya";
import { createSystemOneModel, MissingCredentialsError } from "./system-one";
import type { HubModel } from "@/generated/prisma/client";

/** System One models added from the Hugging Face Hub (see
 * src/lib/huggingface/models.ts for the `system-one` gate). The model id is
 * the Hub repo id. Laya fine-tunes go to the configured laya-serve under
 * their `layaCheckpointName`, which its operator registers in
 * LAYA_EXTRA_MODELS; every other repo goes to the /v1/systemone server
 * saved with it. */

export function toHubModelDto(m: HubModel): HubModelDto {
  return {
    id: m.id,
    repoId: m.repoId,
    runtime: m.runtime as HubRuntime,
    baseUrl: m.baseUrl,
    hasApiKey: Boolean(m.apiKey),
    family: m.family,
    pipelineTag: m.pipelineTag,
    tags: m.tags,
    createdAt: m.createdAt.toISOString(),
    layaName: m.runtime === "laya" ? layaCheckpointName(m.repoId) : null,
  };
}

// Cached briefly so a generation run doesn't query per row; the TTL lets the
// worker see models added or removed in the web app.
const TTL_MS = 5_000;
let cache: { at: number; models: Map<string, HubModel> } | null = null;

async function registry(): Promise<Map<string, HubModel>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.models;
  const rows = await prisma.hubModel.findMany();
  cache = { at: Date.now(), models: new Map(rows.map((r) => [r.repoId, r])) };
  return cache.models;
}

export function invalidateHubModelCache() {
  cache = null;
}

export async function getHubModel(repoId: string): Promise<HubModel | null> {
  return (await registry()).get(repoId) ?? null;
}

/** Where to send a Hub model's requests, or null when its server isn't set. */
export async function getHubModelConfig(repoId: string): Promise<{ runtime: HubRuntime; baseURL: string; apiKey: string } | null> {
  const entry = await getHubModel(repoId);
  if (!entry) return null;
  if (entry.runtime === "laya") {
    const laya = await getLayaConfig();
    return laya ? { runtime: "laya", ...laya } : null;
  }
  if (!entry.baseUrl) return null;
  // The SDK insists on a key; an open server ignores it.
  const apiKey = (entry.apiKey ? decrypt(entry.apiKey) : null) || "hub-local";
  return { runtime: "endpoint", baseURL: entry.baseUrl.replace(/\/+$/, ""), apiKey };
}

const clients = new Map<string, { signature: string; client: TypeSafeClient }>();

async function getClient(repoId: string): Promise<TypeSafeClient> {
  const entry = await getHubModel(repoId);
  if (!entry) {
    throw new MissingCredentialsError(`${repoId} isn't added. Add it from Hugging Face in the model picker or on the Settings page.`);
  }
  const config = await getHubModelConfig(repoId);
  if (!config) {
    throw new MissingCredentialsError(
      entry.runtime === "laya"
        ? `${repoId} runs on laya-serve, which isn't configured. Add a server URL on the Settings page or set LAYA_BASE_URL.`
        : `${repoId} has no server URL. Add one on the Settings page.`,
    );
  }
  const signature = `${config.baseURL}|${config.apiKey}`;
  const cached = clients.get(repoId);
  if (cached?.signature === signature) return cached.client;
  const client = new TypeSafeClient({ baseURL: config.baseURL, apiKey: config.apiKey });
  clients.set(repoId, { signature, client });
  return client;
}

export const hubDecisionModel = createSystemOneModel({
  provider: HUB_PROVIDER,
  label: "Hugging Face model",
  // Never used: every Hub column stores its repo id.
  defaultModel: "",
  getClient,
  // laya-serve pins a registered checkpoint by its name (a raw third-party
  // repo id is a 422 there); single-checkpoint servers such as kev.serve
  // ignore the field, so they get the repo id.
  resolveModel: async (repoId) => ((await getHubModel(repoId))?.runtime === "laya" ? layaCheckpointName(repoId) : repoId),
  // Each family defines confidence its own way; recompute so a review
  // threshold means the same thing on every model.
  normalizeConfidence: true,
});

/** Built-in catalog models, plus Hub models that have been added. */
export async function isUsableModel(provider: string, identifier: string): Promise<boolean> {
  if (provider === HUB_PROVIDER) return Boolean(await getHubModel(identifier));
  return isKnownModel(provider, identifier);
}

/** 422 when a request names a Hub model that hasn't been added (or was
 * removed). Other providers are checked by their own schemas. */
export async function assertHubModelAdded(provider: string | undefined, identifier: string | undefined): Promise<void> {
  if (provider !== HUB_PROVIDER) return;
  if (!identifier || !(await getHubModel(identifier))) {
    throw new ApiError(422, `${identifier ?? "That model"} isn't added. Add it from Hugging Face first.`);
  }
}
