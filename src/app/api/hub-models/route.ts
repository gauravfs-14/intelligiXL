import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApiError, withErrorHandling } from "@/lib/api/respond";
import { getSystemOneModel } from "@/lib/huggingface/models";
import { normalizeServerUrl } from "@/lib/huggingface/validate-url";
import { invalidateHubModelCache, toHubModelDto } from "@/lib/decision-models/hub";
import { encrypt } from "@/lib/settings/crypto";

// System One models added from the Hugging Face Hub. Shared by every
// workspace, like the provider settings. API keys are write-only.
export const GET = withErrorHandling(async () => {
  const models = await prisma.hubModel.findMany({ orderBy: { createdAt: "asc" } });
  return NextResponse.json({ models: models.map(toHubModelDto) });
});

const createSchema = z.object({
  repoId: z.string().min(1).max(200),
  baseUrl: z.string().max(2048).optional(),
  apiKey: z.string().max(2048).optional(),
});

export const POST = withErrorHandling(async (req: Request) => {
  const body = createSchema.parse(await req.json());
  // Throws unless the repo exists and is tagged system-one on the Hub.
  const info = await getSystemOneModel(body.repoId);

  const existing = await prisma.hubModel.findUnique({ where: { repoId: info.repoId } });
  if (existing) throw new ApiError(409, `${info.repoId} is already added.`);

  const baseUrl = body.baseUrl?.trim() ? normalizeServerUrl(body.baseUrl) : null;
  if (info.runtime === "endpoint" && !baseUrl) {
    throw new ApiError(422, `${info.repoId} isn't a Laya checkpoint, so it needs its own server. Enter the URL of a server running it.`);
  }
  const apiKey = body.apiKey?.trim() ? encrypt(body.apiKey.trim()) : null;

  const model = await prisma.hubModel.create({
    data: {
      repoId: info.repoId,
      runtime: info.runtime,
      // laya-serve's URL comes from the Laya settings; never store a second one.
      baseUrl: info.runtime === "endpoint" ? baseUrl : null,
      apiKey: info.runtime === "endpoint" ? apiKey : null,
      family: info.family,
      pipelineTag: info.pipelineTag,
      tags: info.tags,
    },
  });
  invalidateHubModelCache();
  return NextResponse.json({ model: toHubModelDto(model) }, { status: 201 });
});
