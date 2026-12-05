import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity } from "@/lib/activity/log";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  column: z.string().min(1).nullable(),
  /** Raw value -> option name. */
  mapping: z.record(z.string(), z.string()).optional(),
});

// Sets the reference (gold) column used for evaluation. It's never sent to
// a model: only source columns are.
export const PUT = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const body = schema.parse(await req.json());
  const sc = await prisma.smartColumn.findUnique({
    where: { id },
    include: { dataset: { include: { columns: true } } },
  });
  if (!sc) notFound("Smart Column");
  if (body.column && !sc.dataset.columns.some((c) => c.name === body.column)) {
    throw new ApiError(422, `The dataset has no column named “${body.column}”.`);
  }
  if (body.column && sc.activeVersionId) {
    const v = await prisma.smartColumnVersion.findUnique({ where: { id: sc.activeVersionId }, select: { sourceColumns: true } });
    if (v?.sourceColumns.includes(body.column)) {
      throw new ApiError(422, `“${body.column}” is a source column, so the model can already see it. Pick a column the model doesn't read.`);
    }
  }
  const updated = await prisma.smartColumn.update({
    where: { id },
    data: {
      referenceColumn: body.column,
      referenceMapping: body.column ? (body.mapping ?? sc.referenceMapping ?? Prisma.DbNull) : Prisma.DbNull,
    },
    select: { id: true, referenceColumn: true, referenceMapping: true },
  });
  await logActivity({
    workspaceId: sc.workspaceId,
    category: "research",
    action: body.column ? "reference.set" : "reference.cleared",
    summary: body.column ? `Set “${body.column}” as the reference labels for “${sc.name}”` : `Removed the reference labels from “${sc.name}”`,
    dataset: { id: sc.datasetId, name: sc.dataset.filename },
    metadata: { smartColumnId: id, column: body.column, mapping: body.mapping ?? null },
  });
  return NextResponse.json({ smartColumn: updated });
});
