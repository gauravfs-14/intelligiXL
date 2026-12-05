import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withErrorHandling } from "@/lib/api/respond";
import { searchSystemOneModels } from "@/lib/huggingface/models";
import type { HubSearchResult } from "@/lib/decision-models/catalog";

// Searches the Hub for System One models only (tag `system-one`).
export const GET = withErrorHandling(async (req: Request) => {
  const q = new URL(req.url).searchParams.get("q")?.slice(0, 100) ?? "";
  const [hits, added] = await Promise.all([searchSystemOneModels(q), prisma.hubModel.findMany({ select: { repoId: true } })]);
  const addedIds = new Set(added.map((m) => m.repoId));
  const results: HubSearchResult[] = hits.map((h) => ({ ...h, added: addedIds.has(h.repoId) }));
  return NextResponse.json({ results });
});
