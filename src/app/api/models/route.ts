import { NextResponse } from "next/server";
import { HUB_PROVIDER, JEV_MODELS, KEV_MODELS, LAYA_MODELS, hubModelShortName, type ModelProviderInfo } from "@/lib/decision-models/catalog";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/settings";
import { checkHubModel, checkKevModel, checkLaya } from "@/lib/settings/connections";
import { withErrorHandling } from "@/lib/api/respond";

async function typesafeProvider(): Promise<ModelProviderInfo> {
  const available = Boolean(await getSetting("TYPESAFE_API_KEY"));
  const unavailableReason = available ? undefined : "Add your TypeSafe API key on the Settings page to enable Jev.";
  return {
    id: "typesafe",
    name: "TypeSafe",
    tagline: "Calibrated System One decision models (Jev).",
    available,
    unavailableReason,
    models: JEV_MODELS.map((m) => ({ ...m, available, unavailableReason })),
  };
}

async function layaProvider(): Promise<ModelProviderInfo> {
  const base = { id: "laya" as const, name: "Laya", tagline: "Open-weights System One engine, self-hosted via laya-serve." };
  const toOptions = (available: boolean, unavailableReason?: string) =>
    LAYA_MODELS.map((m) => ({
      id: m.id,
      provider: m.provider,
      name: m.name,
      variant: m.variant,
      description: m.description,
      tags: m.tags,
      recommended: m.recommended,
      available,
      unavailableReason,
    }));

  const status = await checkLaya();
  if (!status.ok) {
    const reason =
      status.message === "No server URL set."
        ? "Add a laya-serve URL on the Settings page to enable."
        : status.message;
    return { ...base, available: false, unavailableReason: reason, models: toOptions(false, reason) };
  }
  return { ...base, available: true, models: toOptions(true) };
}

async function kevProvider(): Promise<ModelProviderInfo> {
  const statuses = await Promise.all(KEV_MODELS.map(checkKevModel));
  const models = KEV_MODELS.map((m, i) => {
    const status = statuses[i];
    const unavailableReason = !status
      ? `Run \`make kev KEV_SIZE=${m.variant.toLowerCase()}\` and add its URL on the Settings page.`
      : status.ok
        ? undefined
        : status.message;
    return {
      id: m.id,
      provider: m.provider,
      name: m.name,
      variant: m.variant,
      description: m.description,
      tags: m.tags,
      recommended: m.recommended,
      available: Boolean(status?.ok),
      unavailableReason,
    };
  });
  const available = models.some((m) => m.available);
  return {
    id: "kev",
    name: "Kev",
    tagline: "Open-weights decision models on Qwen, self-hosted via kev.serve.",
    available,
    unavailableReason: available ? undefined : "Add a Kev server URL on the Settings page to enable.",
    models,
  };
}

/** System One models added from the Hugging Face Hub. Always listed, even
 * when empty, so the picker can offer "Add from Hugging Face". */
async function huggingFaceProvider(): Promise<ModelProviderInfo> {
  const entries = await prisma.hubModel.findMany({ orderBy: { createdAt: "asc" } });
  const statuses = await Promise.all(entries.map(checkHubModel));
  const models = entries.map((m, i) => ({
    id: m.repoId,
    provider: HUB_PROVIDER,
    name: hubModelShortName(m.repoId),
    variant: m.repoId.split("/")[0] ?? "",
    description:
      m.runtime === "laya"
        ? `Laya checkpoint from ${m.repoId}, served by your laya-serve.`
        : `${m.family ? `${m.family} model` : "System One model"} from ${m.repoId}, served at ${m.baseUrl ? new URL(m.baseUrl).host : "its own server"}.`,
    tags: ["Hugging Face", ...m.tags.filter((t) => t !== "transformers").slice(0, 2)],
    available: statuses[i].ok,
    unavailableReason: statuses[i].ok ? undefined : statuses[i].message,
  }));
  return {
    id: HUB_PROVIDER,
    name: "Hugging Face",
    tagline: "System One models from the Hugging Face Hub.",
    available: true,
    models,
  };
}

// Model picker source for the Smart Column Builder. Never includes secrets
// (API keys, base URLs) — only what the UI needs to render the selector.
export const GET = withErrorHandling(async () => {
  const providers: ModelProviderInfo[] = await Promise.all([typesafeProvider(), layaProvider(), kevProvider(), huggingFaceProvider()]);
  return NextResponse.json({ providers });
});
