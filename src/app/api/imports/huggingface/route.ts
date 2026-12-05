import { NextResponse } from "next/server";
import { z } from "zod";
import { DatasetFormat } from "@/generated/prisma/client";
import { parseDataset } from "@/lib/parsing";
import { storage } from "@/lib/storage";
import { getPreset } from "@/lib/huggingface/presets";
import { inspectDataset, MAX_IMPORT_ROWS, stageHubImport } from "@/lib/huggingface/hub";
import { ApiError, withErrorHandling } from "@/lib/api/respond";

export const runtime = "nodejs";

// ?dataset=owner/name — configs, splits, features and row counts.
export const GET = withErrorHandling(async (req: Request) => {
  const dataset = new URL(req.url).searchParams.get("dataset");
  if (!dataset) throw new ApiError(422, "dataset is required.");
  return NextResponse.json({ splits: await inspectDataset(dataset) });
});

const schema = z.object({
  workspaceId: z.string().min(1),
  preset: z.string().optional(),
  dataset: z.string().optional(),
  config: z.string().optional(),
  split: z.string().optional(),
  textColumns: z.array(z.string().min(1)).optional(),
  labelColumn: z.string().nullable().optional(),
  labelSubset: z.array(z.string()).optional(),
  limit: z.number().int().min(1).max(MAX_IMPORT_ROWS).optional(),
  seed: z.number().int().min(0).optional(),
});

// Stages a Hub split as JSONL and returns the same preview as an upload, so
// the upload modal's confirm step imports it. With `preset`, the preset's
// columns and label mapping are used and its Smart Column is returned too.
export const POST = withErrorHandling(async (req: Request) => {
  const body = schema.parse(await req.json());
  const preset = body.preset ? getPreset(body.preset) : undefined;
  if (body.preset && !preset) throw new ApiError(422, `Unknown preset "${body.preset}".`);

  const dataset = preset?.hub.dataset ?? body.dataset;
  const config = body.config ?? preset?.hub.config;
  const split = body.split ?? preset?.hub.split;
  const textColumns = body.textColumns ?? preset?.textColumns;
  if (!dataset || !config || !split || !textColumns?.length) throw new ApiError(422, "dataset, config, split and textColumns are required.");

  const staged = await stageHubImport(body.workspaceId, {
    dataset,
    config,
    split,
    textColumns,
    labelColumn: body.labelColumn === undefined ? (preset?.labelColumn ?? null) : body.labelColumn,
    labelAs: preset?.referenceName,
    labelMap: preset?.labelMap,
    labelSubset: body.labelSubset,
    limit: body.limit ?? preset?.defaultLimit ?? 2000,
    seed: body.seed ?? 0,
  });

  const parsed = parseDataset(await storage.get(staged.storageKey), DatasetFormat.JSONL);
  const referenceName = preset?.referenceName ?? body.labelColumn ?? null;
  const subsetOptions = preset && body.labelSubset?.length ? Object.fromEntries(Object.entries(preset.smartColumn.options).filter(([k]) => body.labelSubset!.includes(k))) : preset?.smartColumn.options;

  return NextResponse.json({
    storageKey: staged.storageKey,
    filename: staged.filename,
    format: DatasetFormat.JSONL,
    columns: parsed.columns,
    rowCount: parsed.rowCount,
    columnCount: parsed.columnCount,
    warning: parsed.warning,
    sample: parsed.rows.slice(0, 20),
    huggingface: {
      dataset,
      config,
      split,
      sourceRows: staged.sourceRows,
      kept: staged.kept,
      labelCounts: staged.labelCounts,
      referenceColumn: referenceName,
      // Only the reference and the row index stay out of the model's view.
      nonSourceColumns: ["hf_index", ...(referenceName ? [referenceName] : [])],
      preset: preset ? { id: preset.id, name: preset.name, knownOverlap: preset.knownOverlap, smartColumn: { ...preset.smartColumn, options: subsetOptions } } : null,
    },
  });
});
