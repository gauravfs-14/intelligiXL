import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { modelDisplayName } from "@/lib/decision-models/catalog";
import { ACTIVE_JOB_STATUSES } from "@/lib/jobs/enqueue";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity } from "@/lib/activity/log";

type Params = { params: Promise<{ id: string }> };

export const DELETE = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const run = await prisma.comparisonRun.findUnique({
    where: { id },
    include: { smartColumnVersion: { include: { smartColumn: { include: { dataset: { select: { id: true, filename: true } } } } } } },
  });
  if (!run) notFound("Comparison run");
  const active = await prisma.job.findFirst({ where: { comparisonRunId: id, status: { in: ACTIVE_JOB_STATUSES } } });
  if (active) throw new ApiError(409, "This comparison is still running. Cancel it in the Jobs panel first.", [active.id]);

  await prisma.comparisonRun.delete({ where: { id } });
  const sc = run.smartColumnVersion.smartColumn;
  await logActivity({
    workspaceId: sc.workspaceId,
    category: "research",
    action: "comparison.deleted",
    summary: `Deleted the ${modelDisplayName(run.modelProvider, run.modelIdentifier)} comparison on “${sc.name}”`,
    dataset: { id: sc.dataset.id, name: sc.dataset.filename },
    metadata: { comparisonRunId: id },
  });
  return NextResponse.json({ ok: true });
});
