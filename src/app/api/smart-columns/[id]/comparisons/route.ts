import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { JobType, PredictionStatus } from "@/generated/prisma/client";
import { modelDisplayName } from "@/lib/decision-models/catalog";
import { isUsableModel } from "@/lib/decision-models/hub";
import { modelProviderSchema } from "@/lib/validation/smart-column";
import { ACTIVE_JOB_STATUSES, enqueueJob } from "@/lib/jobs/enqueue";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity, plural } from "@/lib/activity/log";

type Params = { params: Promise<{ id: string }> };

// Comparison runs on the column's active version: other models answering the
// same question on the same rows, with progress and agreement with the
// column's own model.
export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const sc = await prisma.smartColumn.findUnique({ where: { id }, include: { dataset: { select: { rowCount: true } } } });
  if (!sc) notFound("Smart Column");
  if (!sc.activeVersionId) return NextResponse.json({ runs: [] });

  const runs = await prisma.comparisonRun.findMany({
    where: { smartColumnVersionId: sc.activeVersionId },
    orderBy: { createdAt: "asc" },
    include: { jobs: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const primary = await prisma.prediction.findMany({
    where: { smartColumnVersionId: sc.activeVersionId, status: PredictionStatus.SUCCESS },
    select: { datasetRowId: true, predictedLabel: true },
  });
  const primaryByRow = new Map(primary.map((p) => [p.datasetRowId, p.predictedLabel]));

  const out = await Promise.all(
    runs.map(async (run) => {
      const preds = await prisma.comparisonPrediction.findMany({
        where: { comparisonRunId: run.id },
        select: { datasetRowId: true, status: true, predictedLabel: true },
      });
      let both = 0;
      let agree = 0;
      for (const p of preds) {
        if (p.status !== PredictionStatus.SUCCESS) continue;
        const label = primaryByRow.get(p.datasetRowId);
        if (label === undefined) continue;
        both += 1;
        if (label === p.predictedLabel) agree += 1;
      }
      return {
        id: run.id,
        modelProvider: run.modelProvider,
        modelIdentifier: run.modelIdentifier,
        modelName: modelDisplayName(run.modelProvider, run.modelIdentifier),
        createdAt: run.createdAt,
        succeeded: preds.filter((p) => p.status === PredictionStatus.SUCCESS).length,
        failed: preds.filter((p) => p.status === PredictionStatus.FAILED).length,
        totalRows: sc.dataset.rowCount,
        agreement: both ? agree / both : null,
        compared: both,
        latestJob: run.jobs[0] ?? null,
      };
    }),
  );
  return NextResponse.json({ runs: out });
});

const createSchema = z.object({ modelProvider: modelProviderSchema, modelIdentifier: z.string().min(1) });

// Starts (or resumes) a comparison run. Re-posting the same model resumes
// the existing run: rows it already answered are skipped.
export const POST = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const body = createSchema.parse(await req.json());
  const sc = await prisma.smartColumn.findUnique({ where: { id }, include: { dataset: true } });
  if (!sc) notFound("Smart Column");
  if (!sc.activeVersionId) throw new ApiError(409, "This Smart Column has no active version yet.");
  if (!(await isUsableModel(body.modelProvider, body.modelIdentifier))) throw new ApiError(422, `Unknown model ${body.modelProvider}:${body.modelIdentifier}.`);
  const version = await prisma.smartColumnVersion.findUniqueOrThrow({ where: { id: sc.activeVersionId } });
  if (version.modelProvider === body.modelProvider && version.modelIdentifier === body.modelIdentifier) {
    throw new ApiError(422, "That's this column's own model. Pick a different model to compare against.");
  }

  const run = await prisma.comparisonRun.upsert({
    where: {
      smartColumnVersionId_modelProvider_modelIdentifier: {
        smartColumnVersionId: version.id,
        modelProvider: body.modelProvider,
        modelIdentifier: body.modelIdentifier,
      },
    },
    create: { smartColumnVersionId: version.id, modelProvider: body.modelProvider, modelIdentifier: body.modelIdentifier },
    update: {},
  });
  const active = await prisma.job.findFirst({ where: { comparisonRunId: run.id, status: { in: ACTIVE_JOB_STATUSES } } });
  if (active) throw new ApiError(409, "This comparison is already running.", [active.id]);

  const name = modelDisplayName(body.modelProvider, body.modelIdentifier);
  const job = await enqueueJob({
    workspaceId: sc.workspaceId,
    jobType: JobType.SMART_COLUMN_COMPARISON,
    totalItems: sc.dataset.rowCount,
    datasetId: sc.datasetId,
    smartColumnId: sc.id,
    smartColumnVersionId: version.id,
    comparisonRunId: run.id,
    label: `${sc.name} · compare with ${name}`,
  });
  await logActivity({
    workspaceId: sc.workspaceId,
    category: "research",
    action: "comparison.started",
    summary: `Started comparing “${sc.name}” with ${name} on ${plural(sc.dataset.rowCount, "row")}`,
    dataset: { id: sc.datasetId, name: sc.dataset.filename },
    metadata: { jobId: job.id, comparisonRunId: run.id },
  });
  return NextResponse.json({ run, job }, { status: 202 });
});
