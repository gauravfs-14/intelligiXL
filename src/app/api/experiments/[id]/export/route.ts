import { prisma } from "@/lib/prisma";
import { simulationToCsvRows, simulationToLatex, toCsv } from "@/lib/evaluation/export";
import type { ExperimentResults } from "@/lib/evaluation/types";
import { ApiError, notFound, withErrorHandling } from "@/lib/api/respond";

type Params = { params: Promise<{ id: string }> };

// ?format=csv | json | latex
export const GET = withErrorHandling(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const format = new URL(req.url).searchParams.get("format") ?? "csv";
  const experiment = await prisma.experiment.findUnique({
    where: { id },
    include: { smartColumn: { select: { name: true, dataset: { select: { filename: true } } } } },
  });
  if (!experiment) notFound("Experiment");
  const results = experiment.results as unknown as ExperimentResults | null;
  if (!results) throw new ApiError(409, "This experiment has no results yet.");

  const base = `${experiment.name}`.replace(/[^\w.-]+/g, "_").slice(0, 80) || "experiment";
  const send = (body: string, type: string, ext: string) =>
    new Response(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${base}.${ext}"` } });

  if (format === "json") {
    return send(JSON.stringify({ experiment: { id, name: experiment.name, config: experiment.config, createdAt: experiment.createdAt }, results }, null, 2), "application/json", "json");
  }
  if (format === "latex") {
    return send(
      simulationToLatex(results.simulation, {
        caption: `Error recall at review budget B on ${experiment.smartColumn.dataset.filename} (${results.primaryModel} annotations${results.peerModels.length ? `; peers: ${results.peerModels.join(", ")}` : ""}). ${results.simulation.errors} errors among ${results.simulation.n} records.`,
        label: `tab:${base.toLowerCase()}`,
      }),
      "application/x-tex",
      "tex",
    );
  }
  if (format !== "csv") throw new ApiError(422, "format must be csv, json or latex.");
  return send(
    toCsv(
      simulationToCsvRows(results.simulation, {
        experiment: experiment.name,
        dataset: experiment.smartColumn.dataset.filename,
        column: experiment.smartColumn.name,
        primary: results.primaryModel,
        peers: results.peerModels.join("+"),
        base_accuracy: results.quality.accuracy.toFixed(4),
      }),
    ),
    "text/csv",
    "csv",
  );
});
