import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { planProgress, planToDto } from "@/lib/review-plans/build";
import { notFound, withErrorHandling } from "@/lib/api/respond";

type Params = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const plan = await prisma.reviewPlan.findUnique({ where: { id } });
  if (!plan) notFound("Review plan");
  return NextResponse.json({ plan: planToDto(plan, await planProgress(plan.items as unknown as { predictionId: string }[])) });
});

// Deleting a plan never touches the reviews recorded while working it.
export const DELETE = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const plan = await prisma.reviewPlan.findUnique({ where: { id }, select: { id: true } });
  if (!plan) notFound("Review plan");
  await prisma.reviewPlan.delete({ where: { id } });
  return NextResponse.json({ ok: true });
});
