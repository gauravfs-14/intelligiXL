import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/respond";
import { loadColumnForSelection } from "@/lib/review-selection/load";
import { summarizeEvaluation } from "@/lib/evaluation/summary";

type Params = { params: Promise<{ id: string }> };

// Every annotator on the active version (the column's model plus comparison
// runs), scored against the reference column, with pairwise agreement.
export const GET = withErrorHandling(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const loaded = await loadColumnForSelection(id);
  return NextResponse.json({
    summary: summarizeEvaluation(loaded),
    version: loaded.version,
    annotators: loaded.annotators,
  });
});
