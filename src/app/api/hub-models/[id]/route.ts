import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { normalizeServerUrl } from "@/lib/huggingface/validate-url";
import { invalidateHubModelCache, toHubModelDto } from "@/lib/decision-models/hub";
import { HUB_PROVIDER } from "@/lib/decision-models/catalog";
import { encrypt } from "@/lib/settings/crypto";
import { checkHubModel } from "@/lib/settings/connections";

type Params = { params: Promise<{ id: string }> };

/** Live reachability of one Hub model's server. */
export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const model = await prisma.hubModel.findUnique({ where: { id } });
  if (!model) notFound("Model");
  return NextResponse.json({ model: toHubModelDto(model), status: await checkHubModel(model) });
});

const updateSchema = z.object({
  baseUrl: z.string().max(2048).optional(),
  // null clears a saved key; omitted keeps it.
  apiKey: z.string().max(2048).nullable().optional(),
});

export const PATCH = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const body = updateSchema.parse(await req.json());
  const model = await prisma.hubModel.findUnique({ where: { id } });
  if (!model) notFound("Model");
  if (model.runtime !== "endpoint") throw new ApiError(422, "This model runs on laya-serve. Change the Laya server URL instead.");

  const data: { baseUrl?: string; apiKey?: string | null } = {};
  if (body.baseUrl !== undefined) {
    if (!body.baseUrl.trim()) throw new ApiError(422, "This model needs a server URL.");
    data.baseUrl = normalizeServerUrl(body.baseUrl);
  }
  if (body.apiKey !== undefined) data.apiKey = body.apiKey?.trim() ? encrypt(body.apiKey.trim()) : null;

  const updated = await prisma.hubModel.update({ where: { id }, data });
  invalidateHubModelCache();
  return NextResponse.json({ model: toHubModelDto(updated) });
});

// Refused while a Smart Column's active version uses the model: its next run
// would fail on every row. Past predictions keep their model id either way.
export const DELETE = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const model = await prisma.hubModel.findUnique({ where: { id } });
  if (!model) notFound("Model");

  const versions = await prisma.smartColumnVersion.findMany({
    where: { modelProvider: HUB_PROVIDER, modelIdentifier: model.repoId },
    select: { id: true, smartColumn: { select: { name: true, activeVersionId: true } } },
  });
  const inUse = versions.filter((v) => v.smartColumn.activeVersionId === v.id).map((v) => v.smartColumn.name);
  if (inUse.length) {
    throw new ApiError(409, `${model.repoId} is the model of ${inUse.length === 1 ? "a Smart Column" : `${inUse.length} Smart Columns`}. Switch ${inUse.length === 1 ? "it" : "them"} to another model first.`, inUse);
  }

  await prisma.hubModel.delete({ where: { id } });
  invalidateHubModelCache();
  return NextResponse.json({ ok: true });
});
