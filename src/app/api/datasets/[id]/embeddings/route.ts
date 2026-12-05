import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { JobType } from "@/generated/prisma/client";
import { ENCODERS, embeddingKey, isEncoderId, parseEmbeddingKey } from "@/lib/embeddings/encoders";
import { ACTIVE_JOB_STATUSES, enqueueJob } from "@/lib/jobs/enqueue";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity, plural } from "@/lib/activity/log";

type Params = { params: Promise<{ id: string }> };

// Which embedding spaces exist for this dataset and how complete they are.
export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const dataset = await prisma.dataset.findUnique({ where: { id }, select: { rowCount: true } });
  if (!dataset) notFound("Dataset");
  const groups = await prisma.rowEmbedding.groupBy({ by: ["key"], where: { datasetId: id }, _count: { _all: true } });
  const jobs = await prisma.job.findMany({
    where: { datasetId: id, jobType: JobType.EMBEDDINGS, status: { in: ACTIVE_JOB_STATUSES } },
    select: { id: true, payload: true, status: true, completedItems: true, totalItems: true },
  });
  return NextResponse.json({
    rowCount: dataset.rowCount,
    spaces: groups.map((g) => ({ key: g.key, ...parseEmbeddingKey(g.key), count: g._count._all })),
    active: jobs,
    encoders: ENCODERS,
  });
});

const schema = z.object({
  encoder: z.string().refine(isEncoderId, "Unknown encoder."),
  sourceColumns: z.array(z.string().min(1)).min(1),
});

export const POST = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const body = schema.parse(await req.json());
  const dataset = await prisma.dataset.findUnique({ where: { id }, include: { columns: true } });
  if (!dataset) notFound("Dataset");
  const missing = body.sourceColumns.filter((c) => !dataset.columns.some((col) => col.name === c));
  if (missing.length) throw new ApiError(422, `Unknown column(s): ${missing.join(", ")}.`);

  const key = embeddingKey(body.encoder as never, body.sourceColumns);
  const running = await prisma.job.findMany({ where: { datasetId: id, jobType: JobType.EMBEDDINGS, status: { in: ACTIVE_JOB_STATUSES } } });
  const same = running.find((j) => {
    const p = j.payload as { encoder?: string; sourceColumns?: string[] } | null;
    return p && embeddingKey(p.encoder as never, p.sourceColumns ?? []) === key;
  });
  if (same) throw new ApiError(409, "These embeddings are already being computed.", [same.id]);

  const encoder = ENCODERS.find((e) => e.id === body.encoder)!;
  const job = await enqueueJob({
    workspaceId: dataset.workspaceId,
    jobType: JobType.EMBEDDINGS,
    totalItems: dataset.rowCount,
    datasetId: id,
    label: `Embeddings · ${encoder.name}`,
    payload: body,
  });
  await logActivity({
    workspaceId: dataset.workspaceId,
    category: "research",
    action: "embeddings.started",
    summary: `Started computing ${encoder.name} embeddings for ${plural(dataset.rowCount, "row")}`,
    dataset: { id, name: dataset.filename },
    metadata: { jobId: job.id, key },
  });
  return NextResponse.json({ job }, { status: 202 });
});
