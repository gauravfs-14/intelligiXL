import { AuthenticationError, APIConnectionError, PermissionDeniedError } from "@typesafe-ai/sdk";
import { getJevClient } from "@/lib/decision-models/jev";
import { getLayaConfig } from "@/lib/decision-models/laya";
import { getKevConfig } from "@/lib/decision-models/kev";
import { KEV_MODELS, layaCheckpointName, layaExtraModelsEntry } from "@/lib/decision-models/catalog";
import { getHubModelConfig } from "@/lib/decision-models/hub";
import type { HubModel } from "@/generated/prisma/client";
import { getSetting } from "./index";
import type { ConnectionStatus } from "./definitions";

const TIMEOUT_MS = 5_000;

/** Verifies the TypeSafe key by listing models (cheap, no inference). */
export async function checkTypeSafe(): Promise<ConnectionStatus> {
  const apiKey = await getSetting("TYPESAFE_API_KEY");
  if (!apiKey) return { provider: "typesafe", ok: false, message: "No API key set." };
  try {
    const client = await getJevClient();
    const models = await client.models.list({ timeout: TIMEOUT_MS, retry: { maxRetries: 0 } });
    return { provider: "typesafe", ok: true, message: `Connected. ${models.length} model${models.length === 1 ? "" : "s"} available.` };
  } catch (err) {
    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
      return { provider: "typesafe", ok: false, message: "TypeSafe rejected this API key." };
    }
    if (err instanceof APIConnectionError) {
      return { provider: "typesafe", ok: false, message: "Couldn't reach api.typesafe.ai." };
    }
    return { provider: "typesafe", ok: false, message: err instanceof Error ? err.message : "Unknown error." };
  }
}

/** Checks laya-serve's /health endpoint. */
export async function checkLaya(): Promise<ConnectionStatus> {
  const config = await getLayaConfig();
  if (!config) return { provider: "laya", ok: false, message: "No server URL set." };
  try {
    const res = await fetch(`${config.baseURL}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) return { provider: "laya", ok: false, message: `laya-serve returned HTTP ${res.status}.` };
    const body = (await res.json().catch(() => ({}))) as { loaded?: string[]; device?: string };
    const loaded = body.loaded?.length ? `Loaded: ${body.loaded.join(", ")}.` : "No checkpoints loaded yet (they download on first use).";
    return { provider: "laya", ok: true, message: `Connected. ${loaded}` };
  } catch {
    // Don't echo the URL back; the page already shows it.
    return { provider: "laya", ok: false, message: "Couldn't reach laya-serve. Is it running?" };
  }
}

/** Checks every configured Kev server's /v1/models and that it is serving
 * the checkpoint its slot says. A 4B server saved under the 0.8B URL would
 * otherwise silently label a whole study with the wrong model. */
export async function checkKevModel(model: (typeof KEV_MODELS)[number]): Promise<{ id: string; name: string; ok: boolean; message: string } | null> {
  const config = await getKevConfig(model.id);
  const name = `Kev-${model.variant}`;
  if (!config) return null;
  try {
    const headers = { authorization: `Bearer ${config.apiKey}` };
    const res = await fetch(`${config.baseURL}/v1/models`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (res.status === 401) return { id: model.id, name, ok: false, message: "The server wants an API key. Set KEV_API_KEY." };
    if (!res.ok) return { id: model.id, name, ok: false, message: `kev.serve returned HTTP ${res.status}.` };
    const body = (await res.json().catch(() => ({}))) as { models?: { run?: string; device?: string; backend?: string }[] };
    const card = body.models?.[0];
    const run = card?.run ?? "";
    if (run && !run.includes(model.run)) {
      return { id: model.id, name, ok: false, message: `This URL is serving ${run}, not ${model.run}.` };
    }
    const where = [card?.device, card?.backend].filter(Boolean).join(" · ");
    return { id: model.id, name, ok: true, message: `Serving ${run || model.run}${where ? ` on ${where}` : ""}.` };
  } catch {
    return { id: model.id, name, ok: false, message: "Couldn't reach kev.serve. Is it running?" };
  }
}

export async function checkKev(): Promise<ConnectionStatus> {
  const results = (await Promise.all(KEV_MODELS.map(checkKevModel))).filter((r): r is NonNullable<typeof r> => r !== null);
  if (!results.length) return { provider: "kev", ok: false, message: "No server URL set." };
  const up = results.filter((r) => r.ok);
  return {
    provider: "kev",
    ok: up.length === results.length,
    message:
      up.length === results.length
        ? `Connected: ${up.map((r) => r.name).join(", ")}.`
        : results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.message}`).join(" "),
    models: results,
  };
}

/** A Hub model is reachable when its server answers. Laya-family models share
 * laya-serve, which downloads the repo on first use, so its health is theirs.
 * Other servers are probed at /v1/models (kev.serve, TypeSafe-compatible),
 * then /health. */
export async function checkHubModel(entry: HubModel): Promise<{ ok: boolean; message: string }> {
  if (entry.runtime === "laya") {
    const laya = await checkLaya();
    if (!laya.ok) {
      return { ok: false, message: laya.message === "No server URL set." ? "Runs on laya-serve. Add its URL under Laya on the Settings page." : laya.message };
    }
    // laya-serve has no model list, but /v1/route (no inference) answers with
    // the pinned name only when that name is registered; an unknown name
    // auto-routes to a built-in checkpoint instead.
    const name = layaCheckpointName(entry.repoId);
    const config = await getLayaConfig();
    try {
      const res = await fetch(`${config!.baseURL}/v1/route`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config!.apiKey}` },
        body: JSON.stringify({ state: { text: "check" }, model: name, questions: { q: { type: "choice", instructions: "check", criteria: { a: null, b: null } } } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) return { ok: false, message: "laya-serve rejected the API key." };
      const body = (await res.json().catch(() => ({}))) as { model?: string };
      if (res.ok && body.model === name) return { ok: true, message: `Registered on laya-serve as ${name}. Downloads from Hugging Face on first use.` };
      return { ok: false, message: `laya-serve doesn't serve it yet. Add ${layaExtraModelsEntry(entry.repoId)} to its LAYA_EXTRA_MODELS and restart it.` };
    } catch {
      return { ok: false, message: "Couldn't reach laya-serve. Is it running?" };
    }
  }
  const config = await getHubModelConfig(entry.repoId);
  if (!config) return { ok: false, message: "No server URL. Add the URL of a server running this model." };
  const headers = { authorization: `Bearer ${config.apiKey}` };
  for (const path of ["/v1/models", "/health"]) {
    try {
      const res = await fetch(`${config.baseURL}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      if (res.status === 401 || res.status === 403) return { ok: false, message: "The server rejected the API key." };
      if (res.ok) return { ok: true, message: "Server is up." };
      if (res.status !== 404) return { ok: false, message: `The server returned HTTP ${res.status}.` };
    } catch {
      return { ok: false, message: "Couldn't reach the server. Is it running?" };
    }
  }
  return { ok: false, message: "The server answered, but has neither /v1/models nor /health. Is it a System One server?" };
}
