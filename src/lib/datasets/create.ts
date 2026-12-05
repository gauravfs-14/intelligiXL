import { prisma } from "@/lib/prisma";
import { DatasetStatus, type ColumnDataType, type DatasetFormat, type Prisma } from "@/generated/prisma/client";
import { parseDataset } from "@/lib/parsing";
import { storage } from "@/lib/storage";
import { logActivity, plural } from "@/lib/activity/log";

export interface CreateDatasetInput {
  workspaceId: string;
  storageKey: string;
  filename: string;
  format: DatasetFormat;
  sheet?: string;
  columns: { name: string; dataType: ColumnDataType; isSource: boolean }[];
}

/** Persists an already-staged file as a dataset: its column schema and
 * every row. Shared by the upload confirm route and the research CLI. */
export async function createDatasetFromStaged(input: CreateDatasetInput) {
  const buffer = await storage.get(input.storageKey);
  const parsed = parseDataset(buffer, input.format, { sheet: input.sheet });

  // Importing several sheets of one workbook would otherwise yield datasets
  // with identical names — tag the sheet in, keeping the extension last so
  // export filenames ("<base>_augmented.csv") still derive cleanly.
  const filename =
    parsed.sheets && parsed.sheets.length > 1 && parsed.sheet
      ? input.filename.replace(/(\.[^.]+)?$/, (ext) => ` (${parsed.sheet})${ext}`)
      : input.filename;

  return prisma.$transaction(
    async (tx) => {
      const created = await tx.dataset.create({
        data: {
          workspaceId: input.workspaceId,
          filename,
          originalFormat: input.format,
          rowCount: parsed.rowCount,
          columnCount: parsed.columnCount,
          storageKey: input.storageKey,
          status: DatasetStatus.READY,
          warning: parsed.warning,
        },
      });

      await tx.datasetColumn.createMany({
        data: input.columns.map((col, position) => ({
          datasetId: created.id,
          name: col.name,
          dataType: col.dataType,
          position,
          isSource: col.isSource,
        })),
      });

      // Chunked so a 10k-row import doesn't build one enormous SQL statement.
      const CHUNK = 500;
      for (let i = 0; i < parsed.rows.length; i += CHUNK) {
        const chunk = parsed.rows.slice(i, i + CHUNK);
        await tx.datasetRow.createMany({
          data: chunk.map((data, j) => ({ datasetId: created.id, rowIndex: i + j, data: data as Prisma.InputJsonValue })),
        });
      }

      await logActivity(
        {
          workspaceId: input.workspaceId,
          category: "datasets",
          action: "dataset.imported",
          summary: `Imported “${filename}” — ${plural(parsed.rowCount, "row")}, ${plural(parsed.columnCount, "column")}`,
          dataset: { id: created.id, name: filename },
          metadata: { format: input.format, rowCount: parsed.rowCount, columnCount: parsed.columnCount, ...(parsed.sheet && { sheet: parsed.sheet }) },
        },
        tx,
      );

      return created;
    },
    { timeout: 60_000 },
  );
}
