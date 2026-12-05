/**
 * Runs a budgeted-review study end to end, headlessly, on the same code the
 * app uses: import benchmark datasets from Hugging Face, annotate every row
 * with each model, embed the rows, then simulate oracle review for every
 * strategy × budget × seed with each model in turn as the primary annotator.
 *
 *   pnpm research research/study.example.json
 *   pnpm research research/study.example.json --only trec,banking77-k10
 *   pnpm research research/study.example.json --analyze-only
 *
 * Idempotent: datasets, columns, predictions and embeddings that already
 * exist in the study's workspace are reused, so a rerun only pays for what's
 * missing. Everything lands in the app too (a workspace named after the
 * study), so results can be inspected in Evaluate and Review.
 *
 * Needs Postgres (DATABASE_URL) and whichever model servers the config
 * names. Redis and the worker are not needed.
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../../src/lib/prisma";
import { DatasetFormat, JobStatus, JobType, SmartColumnType, type Prisma } from "../../src/generated/prisma/client";
import { getDefaultUserId } from "../../src/lib/current-user";
import { getPreset, type BenchmarkPreset } from "../../src/lib/huggingface/presets";
import { stageHubImport } from "../../src/lib/huggingface/hub";
import { parseDataset } from "../../src/lib/parsing";
import { storage } from "../../src/lib/storage";
import { createDatasetFromStaged } from "../../src/lib/datasets/create";
import { runGenerationJob } from "../../src/lib/smart-columns/generate";
import { runEmbeddingJob } from "../../src/lib/embeddings/compute";
import { embeddingKey, type EncoderId } from "../../src/lib/embeddings/encoders";
import { modelDisplayName, type ModelProviderId, type SmartColumnSettings } from "../../src/lib/decision-models/catalog";
import { isUsableModel } from "../../src/lib/decision-models/hub";
import { loadColumnForSelection, withGoldOnly } from "../../src/lib/review-selection/load";
import { annotationQuality, DEFAULT_BUDGETS, rng, shuffle, simulateReview, STRATEGIES, type SimulationResult, type StrategyRun } from "../../src/lib/review-selection";
import { simulationToCsvRows, simulationToLatex, toCsv } from "../../src/lib/evaluation/export";
import { summarizeEvaluation } from "../../src/lib/evaluation/summary";

interface StudyDataset {
  preset: string;
  /** Unique id for this entry; defaults to the preset id (+ -kK). */
  id?: string;
  limit?: number;
  seed?: number;
  /** Keep K labels, chosen with `seed` (label-cardinality study). */
  k?: number;
  labelSubset?: string[];
}

interface StudyAnnotator {
  provider: ModelProviderId;
  model: string;
  settings?: Partial<SmartColumnSettings>;
}

interface StudyConfig {
  name: string;
  datasets: StudyDataset[];
  annotators: StudyAnnotator[];
  /** Which annotators take a turn as the primary: "all" or "provider:model" keys. */
  primaries?: "all" | string[];
  encoder?: EncoderId | null;
  strategies?: "all" | StrategyRun[];
  budgets?: number[];
  seeds?: number;
  resamples?: number;
  baseline?: string;
  out?: string;
}

const args = process.argv.slice(2);
const configPath = args.find((a) => !a.startsWith("--"));
if (!configPath) {
  console.error("usage: pnpm research <study.json> [--only id,id] [--analyze-only]");
  process.exit(1);
}
const only = args.find((a) => a.startsWith("--only"))?.split("=")[1] ?? (args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined);
const analyzeOnly = args.includes("--analyze-only");
const config = JSON.parse(readFileSync(configPath, "utf8")) as StudyConfig;
const outDir = path.resolve(config.out ?? path.join("research", "results", config.name.replace(/[^\w.-]+/g, "_")));
mkdirSync(outDir, { recursive: true });

const log = (...m: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...m);
const key = (a: { provider: string; model: string }) => `${a.provider}:${a.model}`;

function entryId(d: StudyDataset) {
  return d.id ?? `${d.preset}${d.k ? `-k${d.k}` : d.labelSubset ? `-sub${d.labelSubset.length}` : ""}`;
}

function labelSubsetFor(d: StudyDataset, preset: BenchmarkPreset): string[] | undefined {
  if (d.labelSubset) return d.labelSubset;
  if (!d.k) return undefined;
  const labels = Object.keys(preset.smartColumn.options);
  if (d.k >= labels.length) return undefined;
  return shuffle(labels, rng(1000 + (d.seed ?? 0))).slice(0, d.k).sort();
}

async function ensureWorkspace(): Promise<string> {
  const ownerId = await getDefaultUserId();
  const existing = await prisma.workspace.findFirst({ where: { name: config.name, ownerId } });
  if (existing) return existing.id;
  const ws = await prisma.workspace.create({ data: { name: config.name, ownerId, description: "Created by scripts/research/run.ts" } });
  return ws.id;
}

async function ensureDataset(workspaceId: string, d: StudyDataset, preset: BenchmarkPreset, subset: string[] | undefined) {
  const filename = `${entryId(d)}-${preset.hub.split}-n${d.limit ?? preset.defaultLimit}-s${d.seed ?? 0}.jsonl`;
  const existing = await prisma.dataset.findFirst({ where: { workspaceId, filename } });
  if (existing) return existing;
  log(`importing ${preset.hub.dataset} → ${filename}`);
  const staged = await stageHubImport(workspaceId, {
    dataset: preset.hub.dataset,
    config: preset.hub.config,
    split: preset.hub.split,
    textColumns: preset.textColumns,
    labelColumn: preset.labelColumn,
    labelAs: preset.referenceName,
    labelMap: preset.labelMap,
    labelSubset: subset,
    limit: d.limit ?? preset.defaultLimit,
    seed: d.seed ?? 0,
  });
  const parsed = parseDataset(await storage.get(staged.storageKey), DatasetFormat.JSONL);
  const hidden = new Set(["hf_index", preset.referenceName]);
  return createDatasetFromStaged({
    workspaceId,
    storageKey: staged.storageKey,
    filename,
    format: DatasetFormat.JSONL,
    columns: parsed.columns.map((c) => ({ ...c, isSource: !hidden.has(c.name) })),
  });
}

async function ensureColumn(workspaceId: string, datasetId: string, preset: BenchmarkPreset, subset: string[] | undefined) {
  const first = config.annotators[0];
  const existing = await prisma.smartColumn.findUnique({ where: { datasetId_name: { datasetId, name: preset.smartColumn.name } } });
  if (existing) return existing;
  const options = subset ? Object.fromEntries(Object.entries(preset.smartColumn.options).filter(([k]) => subset.includes(k))) : preset.smartColumn.options;
  const sc = await prisma.smartColumn.create({
    data: { workspaceId, datasetId, name: preset.smartColumn.name, type: SmartColumnType.CATEGORICAL, referenceColumn: preset.referenceName },
  });
  const version = await prisma.smartColumnVersion.create({
    data: {
      smartColumnId: sc.id,
      versionNumber: 1,
      question: preset.smartColumn.question,
      instructions: preset.smartColumn.instructions,
      sourceColumns: preset.textColumns,
      labels: options as Prisma.InputJsonValue,
      modelProvider: first.provider,
      modelIdentifier: first.model,
      settings: { confidenceThreshold: 0.8, lowConfidenceAction: "flag", concurrency: 8, timeoutMs: 60_000, maxRetries: 3, ...first.settings } as Prisma.InputJsonValue,
    },
  });
  return prisma.smartColumn.update({ where: { id: sc.id }, data: { activeVersionId: version.id } });
}

/** Runs a job inline, in this process, exactly as the worker would. */
async function runInline(data: Prisma.JobUncheckedCreateInput, runner: (id: string) => Promise<void>) {
  const job = await prisma.job.create({ data: { ...data, status: JobStatus.QUEUED } });
  await runner(job.id);
  const done = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
  return done;
}

async function annotate(sc: { id: string; workspaceId: string; datasetId: string; activeVersionId: string | null; name: string }, rowCount: number) {
  const version = await prisma.smartColumnVersion.findUniqueOrThrow({ where: { id: sc.activeVersionId! } });
  const [first, ...rest] = config.annotators;
  const ok = await prisma.prediction.count({ where: { smartColumnVersionId: version.id, status: "SUCCESS" } });
  if (ok < rowCount) {
    log(`  ${modelDisplayName(first.provider, first.model)}: ${ok}/${rowCount} done, running`);
    const job = await runInline(
      { workspaceId: sc.workspaceId, jobType: JobType.SMART_COLUMN_GENERATION, totalItems: rowCount, datasetId: sc.datasetId, smartColumnId: sc.id, smartColumnVersionId: version.id },
      runGenerationJob,
    );
    log(`  ${modelDisplayName(first.provider, first.model)}: ${job.completedItems} ok, ${job.failedItems} failed`);
  }
  for (const a of rest) {
    const run = await prisma.comparisonRun.upsert({
      where: { smartColumnVersionId_modelProvider_modelIdentifier: { smartColumnVersionId: version.id, modelProvider: a.provider, modelIdentifier: a.model } },
      create: { smartColumnVersionId: version.id, modelProvider: a.provider, modelIdentifier: a.model },
      update: {},
    });
    const done = await prisma.comparisonPrediction.count({ where: { comparisonRunId: run.id, status: "SUCCESS" } });
    if (done >= rowCount) continue;
    log(`  ${modelDisplayName(a.provider, a.model)}: ${done}/${rowCount} done, running`);
    const job = await runInline(
      {
        workspaceId: sc.workspaceId,
        jobType: JobType.SMART_COLUMN_COMPARISON,
        totalItems: rowCount,
        datasetId: sc.datasetId,
        smartColumnId: sc.id,
        smartColumnVersionId: version.id,
        comparisonRunId: run.id,
        label: `${sc.name} · compare with ${modelDisplayName(a.provider, a.model)}`,
      },
      runGenerationJob,
    );
    log(`  ${modelDisplayName(a.provider, a.model)}: ${job.completedItems} ok, ${job.failedItems} failed`);
  }
  return version;
}

async function embed(workspaceId: string, datasetId: string, sourceColumns: string[], rowCount: number) {
  if (!config.encoder) return;
  const k = embeddingKey(config.encoder, sourceColumns);
  const have = await prisma.rowEmbedding.count({ where: { datasetId, key: k } });
  if (have >= rowCount) return;
  log(`  embedding with ${config.encoder}`);
  await runInline({ workspaceId, jobType: JobType.EMBEDDINGS, totalItems: rowCount, datasetId, label: `Embeddings · ${config.encoder}`, payload: { encoder: config.encoder, sourceColumns } }, runEmbeddingJob);
}

interface RunRecord {
  dataset: string;
  primary: string;
  peers: string[];
  n: number;
  errors: number;
  accuracy: number;
  labels: number;
  simulation: SimulationResult;
}

async function main() {
  // Hub models live in the database, so this check can't run at import time.
  for (const a of config.annotators) {
    if (!(await isUsableModel(a.provider, a.model))) throw new Error(`Unknown model ${key(a)}.`);
  }
  const workspaceId = await ensureWorkspace();
  const strategies: StrategyRun[] = !config.strategies || config.strategies === "all" ? STRATEGIES.map((s) => ({ id: s.id })) : config.strategies;
  const budgets = config.budgets ?? DEFAULT_BUDGETS;
  const records: RunRecord[] = [];
  const quality: Record<string, unknown>[] = [];
  const csvRows: string[][] = [];

  for (const d of config.datasets) {
    const id = entryId(d);
    if (only && !only.split(",").includes(id)) continue;
    const preset = getPreset(d.preset);
    if (!preset) throw new Error(`Unknown preset "${d.preset}".`);
    const subset = labelSubsetFor(d, preset);
    log(`== ${id}${subset ? ` (K=${subset.length})` : ""}`);

    const dataset = await ensureDataset(workspaceId, d, preset, subset);
    const sc = await ensureColumn(workspaceId, dataset.id, preset, subset);
    if (!analyzeOnly) {
      const version = await annotate(sc, dataset.rowCount);
      await embed(workspaceId, dataset.id, version.sourceColumns, dataset.rowCount);
    }

    const all = await loadColumnForSelection(sc.id);
    const summary = summarizeEvaluation(all);
    for (const a of summary.annotators) {
      if (!a.quality) continue;
      quality.push({
        dataset: id,
        model: a.model,
        labels: summary.labels.length,
        scored: a.scored,
        accuracy: a.quality.accuracy,
        macro_f1: a.quality.macroF1,
        ece: a.quality.ece,
        brier: a.quality.brier,
        nll: a.quality.nll,
      });
    }
    writeFileSync(path.join(outDir, `${id}.quality.json`), JSON.stringify(summary, null, 2));
    writeFileSync(path.join(outDir, `${id}.rows.csv`), toCsv(rowTable(all)));

    const wanted = new Set(config.primaries && config.primaries !== "all" ? config.primaries : config.annotators.map(key));
    for (const ann of all.annotators) {
      if (!wanted.has(`${ann.provider}:${ann.identifier}`)) continue;
      const loaded = await loadColumnForSelection(sc.id, { primary: ann.ref, encoder: config.encoder ?? null });
      const scored = withGoldOnly(loaded);
      if (scored.input.items.length < 10) {
        log(`  skip ${ann.model} as primary: only ${scored.input.items.length} scorable rows`);
        continue;
      }
      const q = annotationQuality(scored.input.labels, scored.gold, scored.input.items.map((i) => i.predicted), scored.input.items.map((i) => i.probs));
      const t0 = Date.now();
      const simulation = simulateReview(scored.input, scored.gold, {
        strategies,
        budgets,
        seeds: config.seeds ?? 5,
        resamples: config.resamples ?? 1000,
        baseline: config.baseline ?? "least-confidence",
      });
      log(`  primary ${ann.model}: acc ${(q.accuracy * 100).toFixed(1)}%, ${simulation.errors} errors, simulated in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      const rec: RunRecord = {
        dataset: id,
        primary: ann.model,
        peers: loaded.peers.map((p) => p.model),
        n: simulation.n,
        errors: simulation.errors,
        accuracy: q.accuracy,
        labels: scored.input.labels.length,
        simulation,
      };
      records.push(rec);
      const tag = `${id}.${ann.model.replace(/\s+/g, "-")}`;
      writeFileSync(path.join(outDir, `${tag}.json`), JSON.stringify(rec, null, 2));
      writeFileSync(
        path.join(outDir, `${tag}.tex`),
        simulationToLatex(simulation, {
          caption: `Error recall at review budget B, ${preset.name}${subset ? ` (K=${subset.length})` : ""}, ${ann.model} annotations (accuracy ${(q.accuracy * 100).toFixed(1)}%)${rec.peers.length ? `, peers: ${rec.peers.join(", ")}` : ""}.`,
          label: `tab:${tag.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        }),
      );
      const rows = simulationToCsvRows(simulation, { dataset: id, labels: rec.labels, primary: rec.primary, peers: rec.peers.join("+"), base_accuracy: q.accuracy.toFixed(4) });
      csvRows.push(...(csvRows.length ? rows.slice(1) : rows));
    }
  }

  writeFileSync(path.join(outDir, "curves.csv"), toCsv(csvRows));
  writeFileSync(path.join(outDir, "quality.csv"), toCsv(tabulate(quality)));
  writeFileSync(path.join(outDir, "summary.md"), summarize(records));
  writeFileSync(path.join(outDir, "study.json"), JSON.stringify({ config, ranAt: new Date().toISOString() }, null, 2));
  log(`wrote ${records.length} runs to ${outDir}`);
}

/** One row per dataset row: gold, then each annotator's label, top
 * probability and full distribution (JSON), for analysis outside the app. */
function rowTable(loaded: Awaited<ReturnType<typeof loadColumnForSelection>>): string[][] {
  const { labels } = loaded.input;
  const header = ["row_id", "gold"];
  for (const a of loaded.annotators) {
    const tag = a.model.replace(/\s+/g, "_");
    header.push(`${tag}_label`, `${tag}_p_label`, `${tag}_probs`);
  }
  const out = [header];
  for (const [rowId, g] of loaded.goldByRow) {
    const row = [rowId, g >= 0 ? labels[g] : ""];
    for (const a of loaded.annotators) {
      const ans = loaded.answers.get(a.ref)?.get(rowId);
      row.push(ans ? labels[ans.label] : "", ans ? ans.probs[ans.label].toFixed(6) : "", ans ? JSON.stringify(Object.fromEntries(labels.map((l, i) => [l, Number(ans.probs[i].toFixed(6))]))) : "");
    }
    out.push(row);
  }
  return out;
}

function tabulate(rows: Record<string, unknown>[]): string[][] {
  if (!rows.length) return [[]];
  const keys = Object.keys(rows[0]);
  const cell = (v: unknown) => (typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(4)) : String(v));
  return [keys, ...rows.map((r) => keys.map((k) => cell(r[k])))];
}

/** Cross-run summary: normalized AUEDC per strategy per run, and each
 * strategy's mean rank across runs (1 = best). */
function summarize(records: RunRecord[]): string {
  if (!records.length) return "No runs.\n";
  const keys = [...new Set(records.flatMap((r) => r.simulation.strategies.filter((s) => !s.unavailable).map((s) => s.key)))];
  const names = new Map(records.flatMap((r) => r.simulation.strategies.map((s) => [s.key, s.name] as const)));
  const ranks = new Map<string, number[]>(keys.map((k) => [k, []]));
  for (const r of records) {
    const ordered = r.simulation.strategies.filter((s) => !s.unavailable && s.auedc !== null).sort((a, b) => b.auedc! - a.auedc!);
    ordered.forEach((s, i) => ranks.get(s.key)!.push(i + 1));
  }
  const meanRank = (k: string) => {
    const v = ranks.get(k)!;
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : Infinity;
  };
  keys.sort((a, b) => meanRank(a) - meanRank(b));
  const head = `| Strategy | mean rank | ${records.map((r) => `${r.dataset} · ${r.primary}`).join(" | ")} |`;
  const sep = `|---|---:|${records.map(() => "---:").join("|")}|`;
  const body = keys.map((k) => {
    const cells = records.map((r) => {
      const s = r.simulation.strategies.find((x) => x.key === k);
      return s?.normalizedAuedc === null || s?.normalizedAuedc === undefined ? "—" : s.normalizedAuedc.toFixed(2);
    });
    return `| ${names.get(k)} | ${meanRank(k).toFixed(2)} | ${cells.join(" | ")} |`;
  });
  const runs = records.map((r) => `- **${r.dataset} · ${r.primary}**: ${r.n} records, ${r.labels} labels, accuracy ${(r.accuracy * 100).toFixed(1)}%, ${r.errors} errors; peers: ${r.peers.join(", ") || "none"}`);
  return [
    `# ${config.name}`,
    "",
    "Normalized AUEDC (0 = random, 1 = oracle) over budgets " + (config.budgets ?? DEFAULT_BUDGETS).map((b) => `${b * 100}%`).join(", ") + ". Mean rank across runs by AUEDC (1 = best).",
    "",
    head,
    sep,
    ...body,
    "",
    "## Runs",
    "",
    ...runs,
    "",
  ].join("\n");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
