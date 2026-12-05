import { prisma } from "@/lib/prisma";
import { JobStatus, type Prisma } from "@/generated/prisma/client";
import { annotationQuality, simulateReview } from "@/lib/review-selection";
import { loadColumnForSelection, withGoldOnly } from "@/lib/review-selection/load";
import { JobLogger } from "@/lib/smart-columns/job-log";
import { logActivity } from "@/lib/activity/log";
import type { ExperimentConfig, ExperimentResults } from "./types";

/** Runs a saved experiment: loads the column, keeps rows with a reference
 * label, simulates oracle review for every strategy × budget, and stores
 * the results on the Experiment. */
export async function runExperimentJob(jobId: string): Promise<void> {
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { experiment: true, dataset: true } });
  const log = new JobLogger();
  const experiment = job.experiment;
  const fail = async (message: string) => {
    log.add("error", message);
    await prisma.job.update({ where: { id: jobId }, data: { status: JobStatus.FAILED, finishedAt: new Date(), errorLog: { message }, logs: log.toJson() } });
    if (experiment) await prisma.experiment.update({ where: { id: experiment.id }, data: { status: JobStatus.FAILED, error: message, finishedAt: new Date() } });
  };
  if (!experiment) return fail("Job is missing its experiment.");

  const started = Date.now();
  const config = experiment.config as unknown as ExperimentConfig;
  await prisma.experiment.update({ where: { id: experiment.id }, data: { status: JobStatus.RUNNING } });
  await prisma.job.update({ where: { id: jobId }, data: { status: JobStatus.RUNNING, totalItems: config.strategies.length } });

  try {
    const loaded = await loadColumnForSelection(experiment.smartColumnId, { primary: config.primary, peers: config.peers, encoder: config.encoder });
    if (loaded.version.id !== experiment.smartColumnVersionId) {
      log.add("warning", `The column's active version changed since this experiment was created; evaluating v${loaded.version.versionNumber}.`);
    }
    if (!loaded.smartColumn.referenceColumn) return fail("Set a reference column on this Smart Column first.");
    const scored = withGoldOnly(loaded);
    if (scored.input.items.length < 10) return fail(`Only ${scored.input.items.length} rows have both an annotation and a reference label. Need at least 10.`);

    log.add("info", `Primary: ${loaded.primary.model} · peers: ${loaded.peers.map((p) => p.model).join(", ") || "none"}`);
    log.add("info", `Scoring ${scored.input.items.length.toLocaleString()} rows (${scored.dropped.toLocaleString()} without a usable reference label)`);
    if (config.encoder) log.add("info", `Embeddings: ${Math.round(loaded.embeddingCoverage * 100)}% of rows`);

    const quality = annotationQuality(
      scored.input.labels,
      scored.gold,
      scored.input.items.map((i) => i.predicted),
      scored.input.items.map((i) => i.probs),
    );
    log.add("info", `Primary accuracy ${(quality.accuracy * 100).toFixed(1)}% · ${quality.errors.toLocaleString()} errors to find`);

    const simulation = simulateReview(
      scored.input,
      scored.gold,
      { strategies: config.strategies, budgets: config.budgets, seeds: config.seeds, resamples: config.resamples, baseline: config.baseline },
      (done, total) => {
        log.add("info", `Strategy ${done}/${total} done`);
        void prisma.job.update({ where: { id: jobId }, data: { completedItems: done, logs: log.toJson() } }).catch(() => {});
      },
    );
    for (const s of simulation.strategies) {
      if (s.unavailable) log.add("warning", `${s.name}: skipped. ${s.unavailable}`);
    }

    const results: ExperimentResults = {
      simulation,
      primaryModel: loaded.primary.model,
      peerModels: loaded.peers.map((p) => p.model),
      quality,
      droppedNoGold: scored.dropped,
      embeddingCoverage: loaded.embeddingCoverage,
      durationMs: Date.now() - started,
    };
    await prisma.experiment.update({
      where: { id: experiment.id },
      data: { status: JobStatus.COMPLETED, results: results as unknown as Prisma.InputJsonValue, finishedAt: new Date(), error: null },
    });
    log.add("success", `Done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    await prisma.job.update({
      where: { id: jobId },
      data: { status: JobStatus.COMPLETED, completedItems: config.strategies.length, finishedAt: new Date(), logs: log.toJson() },
    });
    await logActivity({
      workspaceId: job.workspaceId,
      category: "research",
      action: "experiment.completed",
      summary: `Finished experiment “${experiment.name}”`,
      dataset: job.dataset ? { id: job.dataset.id, name: job.dataset.filename } : null,
      metadata: { jobId, experimentId: experiment.id },
    });
  } catch (err) {
    await fail(err instanceof Error ? err.message : String(err));
  }
}
