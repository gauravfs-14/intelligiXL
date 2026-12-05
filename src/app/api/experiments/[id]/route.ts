import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ACTIVE_JOB_STATUSES } from "@/lib/jobs/enqueue";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const experiment = await prisma.experiment.findUnique({
    where: { id },
    include: {
      smartColumn: { select: { name: true, type: true, dataset: { select: { id: true, filename: true } } } },
      jobs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, completedItems: true, totalItems: true } },
    },
  });
  if (!experiment) notFound("Experiment");
  return NextResponse.json({ experiment });
});

export const DELETE = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const experiment = await prisma.experiment.findUnique({ where: { id }, select: { id: true } });
  if (!experiment) notFound("Experiment");
  const active = await prisma.job.findFirst({ where: { experimentId: id, status: { in: ACTIVE_JOB_STATUSES } } });
  if (active) throw new ApiError(409, "This experiment is still running. Cancel it in the Jobs panel first.", [active.id]);
  await prisma.experiment.delete({ where: { id } });
  return NextResponse.json({ ok: true });
});
