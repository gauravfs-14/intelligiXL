import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { JobType, type Prisma } from "@/generated/prisma/client";
import { experimentConfigSchema } from "@/lib/evaluation/schema";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity } from "@/lib/activity/log";

// Saved Evaluation Lab runs. List omits results (they can be large).
export const GET = withErrorHandling(async (req: Request) => {
  const url = new URL(req.url);
  const workspaceId = url.searchParams.get("workspaceId");
  const smartColumnId = url.searchParams.get("smartColumnId") ?? undefined;
  if (!workspaceId) throw new ApiError(422, "workspaceId is required.");
  const experiments = await prisma.experiment.findMany({
    where: { workspaceId, smartColumnId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      workspaceId: true,
      smartColumnId: true,
      smartColumnVersionId: true,
      name: true,
      status: true,
      config: true,
      error: true,
      createdAt: true,
      finishedAt: true,
      smartColumn: { select: { name: true, dataset: { select: { id: true, filename: true } } } },
    },
  });
  return NextResponse.json({ experiments });
});

const createSchema = z.object({
  smartColumnId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  config: experimentConfigSchema,
});

export const POST = withErrorHandling(async (req: Request) => {
  const body = createSchema.parse(await req.json());
  const sc = await prisma.smartColumn.findUnique({ where: { id: body.smartColumnId }, include: { dataset: true } });
  if (!sc) notFound("Smart Column");
  if (!sc.activeVersionId) throw new ApiError(409, "This Smart Column has no active version yet.");
  if (!sc.referenceColumn) throw new ApiError(409, "Set a reference column on this Smart Column before running an experiment.");
  const keys = body.config.strategies.map((s) => s.key ?? s.id);
  if (new Set(keys).size !== keys.length) throw new ApiError(422, "Two strategies share a key. Give repeated strategies distinct keys.");

  const experiment = await prisma.experiment.create({
    data: {
      workspaceId: sc.workspaceId,
      smartColumnId: sc.id,
      smartColumnVersionId: sc.activeVersionId,
      name: body.name,
      config: body.config as Prisma.InputJsonValue,
    },
  });
  const job = await enqueueJob({
    workspaceId: sc.workspaceId,
    jobType: JobType.EXPERIMENT,
    totalItems: body.config.strategies.length,
    datasetId: sc.datasetId,
    smartColumnId: sc.id,
    smartColumnVersionId: sc.activeVersionId,
    experimentId: experiment.id,
    label: `Experiment · ${body.name}`,
  });
  await logActivity({
    workspaceId: sc.workspaceId,
    category: "research",
    action: "experiment.started",
    summary: `Started experiment “${body.name}” on “${sc.name}” (${body.config.strategies.length} strategies × ${body.config.budgets.length} budgets)`,
    dataset: { id: sc.datasetId, name: sc.dataset.filename },
    metadata: { experimentId: experiment.id, jobId: job.id },
  });
  return NextResponse.json({ experiment, job }, { status: 202 });
});
