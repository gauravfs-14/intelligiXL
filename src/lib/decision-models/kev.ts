import { TypeSafeClient } from "@typesafe-ai/sdk";
import { getSetting } from "@/lib/settings";
import { KEV_MODELS } from "./catalog";
import { createSystemOneModel, MissingCredentialsError } from "./system-one";

/** Kev (github.com/jaredpalmer/kev): open-weights decision models on Qwen
 * bases, served by `kev.serve` with TypeSafe's own `POST /v1/systemone`
 * protocol. A server holds exactly one checkpoint, so each catalog model
 * resolves to its own base URL:
 *
 *   KEV_0_8B_BASE_URL  e.g. http://localhost:8009
 *   KEV_4B_BASE_URL    e.g. http://localhost:8010
 *   KEV_9B_BASE_URL, KEV_27B_BASE_URL
 *   KEV_API_KEY        only if the servers were started with KEV_API_KEY
 *
 * All can also be set on the Settings page; env vars take precedence. */
export async function getKevConfig(model: string): Promise<{ baseURL: string; apiKey: string } | null> {
  const entry = KEV_MODELS.find((m) => m.id === model);
  if (!entry) return null;
  const baseURL = await getSetting(entry.settingKey);
  if (!baseURL) return null;
  // The SDK insists on a key; an open kev.serve ignores it.
  return { baseURL: baseURL.replace(/\/+$/, ""), apiKey: (await getSetting("KEV_API_KEY")) || "kev-local" };
}

const clients = new Map<string, { signature: string; client: TypeSafeClient }>();

async function getClient(model: string): Promise<TypeSafeClient> {
  const config = await getKevConfig(model);
  if (!config) {
    const entry = KEV_MODELS.find((m) => m.id === model);
    throw new MissingCredentialsError(
      entry
        ? `Kev ${entry.variant} isn't configured. Add its server URL on the Settings page or set ${entry.settingKey}.`
        : `Unknown Kev model "${model}".`,
    );
  }
  const signature = `${config.baseURL}|${config.apiKey}`;
  const cached = clients.get(model);
  if (cached?.signature === signature) return cached.client;
  const client = new TypeSafeClient({ baseURL: config.baseURL, apiKey: config.apiKey });
  clients.set(model, { signature, client });
  return client;
}

export const kevDecisionModel = createSystemOneModel({
  provider: "kev",
  label: "Kev",
  defaultModel: "kev-0.8b",
  getClient,
  // The server accepts any name and serves its one checkpoint.
  resolveModel: () => "kev-latest",
  // Kev's Choice confidence already matches TypeSafe's, but its Score
  // confidence is 1 − E|level − mode|/D. Recompute both so a review
  // threshold means the same thing on every provider.
  normalizeConfidence: true,
});
