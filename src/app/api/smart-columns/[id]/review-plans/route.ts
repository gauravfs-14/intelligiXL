import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { getStrategy, isStrategyId } from "@/lib/review-selection";
import { isEncoderId } from "@/lib/embeddings/encoders";
import { buildReviewPlan, planProgress, planToDto } from "@/lib/review-plans/build";
import { notFound, withErrorHandling } from "@/lib/api/respond";
import { logActivity, plural } from "@/lib/activity/log";

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const plans = await prisma.reviewPlan.findMany({ where: { smartColumnId: id }, orderBy: { createdAt: "desc" }, take: 20 });
  const dtos = await Promise.all(plans.map(async (p) => planToDto(p, await planProgress(p.items as unknown as { predictionId: string }[]))));
  return NextResponse.json({ plans: dtos });
});

const schema = z.object({
  strategy: z.string().refine(isStrategyId, "Unknown strategy."),
  budget: z.number().int().min(1).max(100_000),
  seed: z.number().int().min(0).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  peerRunIds: z.array(z.string()).optional(),
  encoder: z.string().refine(isEncoderId).nullable().optional(),
  excludeReviewed: z.boolean().optional(),
  /** false = preview the selection without saving a plan. */
  save: z.boolean().optional(),
});

export const POST = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const body = schema.parse(await req.json());
  const sc = await prisma.smartColumn.findUnique({ where: { id }, include: { dataset: { select: { id: true, filename: true } } } });
  if (!sc) notFound("Smart Column");

  const built = await buildReviewPlan(id, {
    strategy: body.strategy as never,
    budget: body.budget,
    seed: body.seed,
    params: body.params as never,
    peerRunIds: body.peerRunIds,
    encoder: (body.encoder ?? null) as never,
    excludeReviewed: body.excludeReviewed,
  });
  const peerRunIds = built.loaded.peers.map((p) => p.ref);
  const extra = { poolSize: built.poolSize, peerModels: built.loaded.peers.map((p) => p.model) };

  if (body.save === false) {
    return NextResponse.json({
      plan: {
        id: "preview",
        smartColumnId: id,
        smartColumnVersionId: built.loaded.version.id,
        strategy: body.strategy,
        params: built.result.params,
        budget: body.budget,
        seed: body.seed ?? 0,
        peerRunIds,
        embeddingKey: built.loaded.embeddingKey,
        items: built.items,
        createdAt: new Date().toISOString(),
        progress: await planProgress(built.items),
        ...extra,
      },
      warning: built.warning,
    });
  }

  const plan = await prisma.reviewPlan.create({
    data: {
      smartColumnId: id,
      smartColumnVersionId: built.loaded.version.id,
      strategy: body.strategy,
      params: built.result.params as Prisma.InputJsonValue,
      budget: body.budget,
      seed: body.seed ?? 0,
      peerRunIds,
      embeddingKey: built.loaded.embeddingKey,
      items: built.items as unknown as Prisma.InputJsonValue,
    },
  });
  await logActivity({
    workspaceId: sc.workspaceId,
    category: "research",
    action: "review-plan.created",
    summary: `Queued ${plural(built.items.length, "record")} of “${sc.name}” for review with ${getStrategy(body.strategy).name}`,
    dataset: { id: sc.dataset.id, name: sc.dataset.filename },
    metadata: { planId: plan.id, strategy: body.strategy, budget: body.budget, peers: extra.peerModels },
  });
  return NextResponse.json({ plan: { ...planToDto(plan, await planProgress(built.items)), ...extra }, warning: built.warning }, { status: 201 });
});
