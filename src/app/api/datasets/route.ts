import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ColumnDataType, DatasetFormat, PredictionStatus, ReviewStatus } from "@/generated/prisma/client";
import { resolveSettings } from "@/lib/decision-models/catalog";
import { storage, storageKeyFor } from "@/lib/storage";
import { ApiError, withErrorHandling } from "@/lib/api/respond";
import { createDatasetFromStaged } from "@/lib/datasets/create";

export const GET = withErrorHandling(async (req: Request) => {
  const workspaceId = new URL(req.url).searchParams.get("workspaceId");
  if (!workspaceId) throw new ApiError(422, "workspaceId is required.");
  const datasets = await prisma.dataset.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { smartColumns: true } },
      smartColumns: {
        select: { id: true, name: true, type: true, activeVersionId: true, versions: { select: { id: true, settings: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  // Per Smart Column: successful predictions under that column's own review
  // threshold that nobody has confirmed/corrected yet — the same set the
  // Review queue opens on, so the dashboard number and the queue agree.
  const withCounts = await Promise.all(
    datasets.map(async ({ smartColumns, ...d }) => ({
      ...d,
      smartColumns: await Promise.all(
        smartColumns.map(async ({ versions, ...sc }) => {
          const active = versions.find((v) => v.id === sc.activeVersionId);
          const settings = resolveSettings(active?.settings);
          const needsReview =
            active && settings.lowConfidenceAction === "flag"
              ? await prisma.prediction.count({
                  where: {
                    smartColumnVersionId: active.id,
                    status: PredictionStatus.SUCCESS,
                    confidence: { lt: settings.confidenceThreshold },
                    OR: [{ review: null }, { review: { status: ReviewStatus.NOT_REVIEWED } }],
                  },
                })
              : 0;
          return { ...sc, needsReview, reviewThreshold: settings.confidenceThreshold };
        }),
      ),
    })),
  );
  return NextResponse.json({ datasets: withCounts });
});

const confirmSchema = z.object({
  workspaceId: z.string().min(1),
  storageKey: z.string().min(1),
  filename: z.string().min(1),
  format: z.nativeEnum(DatasetFormat),
  // XLSX only — which workbook sheet to import (defaults to the first non-empty one).
  sheet: z.string().min(1).optional(),
  columns: z
    .array(
      z.object({
        name: z.string().min(1),
        dataType: z.nativeEnum(ColumnDataType),
        isSource: z.boolean().default(true),
      }),
    )
    .min(1),
});

// FR-003 step 5 — confirm import: re-reads the already-staged file (written
// during POST /api/uploads) and persists the dataset, its column schema, and
// every row.
export const POST = withErrorHandling(async (req: Request) => {
  const body = confirmSchema.parse(await req.json());

  const prefix = storageKeyFor("datasets", body.workspaceId) + "/";
  if (!body.storageKey.startsWith(prefix) || body.storageKey.includes("..")) {
    throw new ApiError(422, "Invalid storageKey for this workspace.");
  }

  if (!(await storage.exists(body.storageKey))) {
    throw new ApiError(410, "The staged upload has expired. Please upload the file again.");
  }

  const dataset = await createDatasetFromStaged(body);

  return NextResponse.json({ dataset }, { status: 201 });
});
