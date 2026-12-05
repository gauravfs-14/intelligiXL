"use client";

import * as React from "react";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { UploadCloud, FileSpreadsheet, AlertTriangle, Check, Sparkles } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineSpinner } from "@/components/ui/states";
import { useConfirmDataset, useUploadDataset, type UploadPreview } from "@/hooks/use-datasets";
import { useDatasetContext } from "@/components/workspace/dataset-context";
import { useModels } from "@/hooks/use-models";
import { apiPost } from "@/lib/api-client";
import { DEFAULT_MODEL_IDENTIFIER, DEFAULT_MODEL_PROVIDER } from "@/lib/decision-models/catalog";
import { cn } from "@/lib/utils";
import { HubImportPanel, type HubPreview } from "./hf-import-panel";

const isHub = (p: UploadPreview | null): p is HubPreview => Boolean(p && "huggingface" in p);

export function UploadModal({ workspaceId, open, onOpenChange }: { workspaceId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const upload = useUploadDataset();
  const confirm = useConfirmDataset();
  const { setDatasetId } = useDatasetContext();
  const [preview, setPreview] = React.useState<UploadPreview | null>(null);
  const [sourceOverrides, setSourceOverrides] = React.useState<Record<string, boolean>>({});
  const [dragActive, setDragActive] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [source, setSource] = React.useState<"file" | "hub">("file");
  const [createColumn, setCreateColumn] = React.useState(true);
  const [presetModel, setPresetModel] = React.useState(`${DEFAULT_MODEL_PROVIDER}:${DEFAULT_MODEL_IDENTIFIER}`);
  const { data: models } = useModels();
  const qc = useQueryClient();

  function reset() {
    setPreview(null);
    setSourceOverrides({});
    upload.reset();
    confirm.reset();
  }

  async function handleFile(file: File) {
    try {
      const result = await upload.mutateAsync({ workspaceId, file });
      setPreview(result);
      setSourceOverrides(Object.fromEntries(result.columns.map((c) => [c.name, true])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.", {
        description: (err as { details?: string[] })?.details?.join(" "),
      });
    }
  }

  // Re-previews the already-staged workbook — no re-upload. On failure (e.g.
  // an empty sheet) the current preview stays, so the user can pick again.
  async function handleSheetChange(sheet: string) {
    if (!preview || sheet === preview.sheet) return;
    try {
      const result = await upload.mutateAsync({ workspaceId, storageKey: preview.storageKey, filename: preview.filename, sheet });
      setPreview(result);
      setSourceOverrides(Object.fromEntries(result.columns.map((c) => [c.name, true])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read that sheet.");
    }
  }

  function handleHubPreview(result: HubPreview) {
    setPreview(result);
    // The reference label and the row index stay hidden from the model.
    const hidden = new Set(result.huggingface.nonSourceColumns);
    setSourceOverrides(Object.fromEntries(result.columns.map((c) => [c.name, !hidden.has(c.name)])));
    setCreateColumn(Boolean(result.huggingface.preset));
  }

  async function createPresetColumn(datasetId: string, hub: HubPreview["huggingface"]) {
    const sc = hub.preset!.smartColumn;
    const [modelProvider, modelIdentifier] = presetModel.split(":");
    const sourceColumns = preview!.columns.filter((c) => sourceOverrides[c.name] ?? true).map((c) => c.name);
    await apiPost("/api/smart-columns", {
      workspaceId,
      datasetId,
      referenceColumn: hub.referenceColumn ?? undefined,
      config: {
        name: sc.name,
        type: Object.keys(sc.options).length === 2 && "yes" in sc.options ? "BINARY" : "CATEGORICAL",
        question: sc.question,
        instructions: sc.instructions,
        labels: sc.options,
        sourceColumns,
        modelProvider,
        modelIdentifier,
      },
    });
    qc.invalidateQueries({ queryKey: ["workbench", datasetId], exact: false });
  }

  async function handleConfirm() {
    if (!preview) return;
    try {
      const { dataset } = await confirm.mutateAsync({
        workspaceId,
        storageKey: preview.storageKey,
        filename: preview.filename,
        format: preview.format,
        sheet: preview.sheet,
        columns: preview.columns.map((c) => ({ ...c, isSource: sourceOverrides[c.name] ?? true })),
      });
      const source = preview.sheets && preview.sheets.length > 1 ? `"${preview.filename}" (${preview.sheet})` : `"${preview.filename}"`;
      toast.success(`${source} imported — ${preview.rowCount.toLocaleString()} rows.`);
      if (isHub(preview) && preview.huggingface.preset && createColumn) {
        try {
          await createPresetColumn(dataset.id, preview.huggingface);
          toast.success(`Created “${preview.huggingface.preset.smartColumn.name}” with reference labels. Generate it from the Data tab.`);
        } catch (err) {
          toast.error(err instanceof Error ? `Dataset imported, but the Smart Column wasn't created: ${err.message}` : "Couldn't create the Smart Column.");
        }
      }
      setDatasetId(dataset.id);
      onOpenChange(false);
      reset();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
      title={preview ? "Confirm import" : source === "hub" ? "Import from Hugging Face" : "Upload a dataset"}
      description={
        preview ? undefined : source === "hub" ? "A labeled public dataset, sampled reproducibly." : "CSV, XLSX, JSON, or JSONL — up to 10,000 rows and 100 columns."
      }
      size="lg"
      preventClose={upload.isPending || confirm.isPending}
    >
      <AnimatePresence mode="wait">
        {!preview ? (
          <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-4">
            <div className="flex gap-1 border-b border-border">
              {(
                [
                  { v: "file", label: "From a file" },
                  { v: "hub", label: "From Hugging Face" },
                ] as const
              ).map((t) => (
                <button
                  key={t.v}
                  type="button"
                  onClick={() => setSource(t.v)}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                    source === t.v ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {source === "hub" ? (
              <HubImportPanel workspaceId={workspaceId} onPreview={handleHubPreview} />
            ) : (
            <div
              className={cn(
                "flex flex-col items-center justify-center gap-3 border-2 border-dashed px-6 py-16 text-center transition-colors",
                dragActive ? "border-primary bg-primary/10" : "border-border",
              )}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFile(file);
              }}
            >
              {upload.isPending ? (
                <>
                  <InlineSpinner className="h-8 w-8" />
                  <p className="text-sm text-muted-foreground">Validating and parsing…</p>
                </>
              ) : (
                <>
                  <UploadCloud className="h-8 w-8 text-muted-foreground" />
                  <p className="text-sm font-medium">Drag a file here, or</p>
                  <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                    Browse files
                  </Button>
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".csv,.xlsx,.json,.jsonl,.ndjson"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFile(file);
                      e.target.value = "";
                    }}
                  />
                </>
              )}
            </div>
            )}
          </motion.div>
        ) : (
          <motion.div key="preview" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex flex-col gap-4">
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <FileSpreadsheet className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">{preview.filename}</span>
              <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                {upload.isPending && <InlineSpinner className="h-3.5 w-3.5" />}
                {preview.rowCount.toLocaleString()} rows · {preview.columnCount} columns
              </span>
            </div>

            {preview.sheets && preview.sheets.length > 1 && (
              <div className="flex items-center gap-3">
                <label htmlFor="upload-sheet" className="shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Sheet
                </label>
                <Select value={preview.sheet} onValueChange={handleSheetChange} disabled={upload.isPending || confirm.isPending}>
                  <SelectTrigger id="upload-sheet" className="max-w-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {preview.sheets.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-xs text-muted-foreground">
                  {preview.sheets.length} sheets in this workbook
                </span>
              </div>
            )}

            {isHub(preview) && (
              <div className="flex flex-col gap-2 rounded-md border border-border px-3 py-2 text-xs">
                <p className="text-muted-foreground">
                  <span className="font-mono text-foreground">{preview.huggingface.dataset}</span> · {preview.huggingface.config}/{preview.huggingface.split} ·{" "}
                  {preview.huggingface.kept.toLocaleString()} of {preview.huggingface.sourceRows.toLocaleString()} rows
                </p>
                {Object.keys(preview.huggingface.labelCounts).length > 0 && (
                  <p className="text-muted-foreground">
                    {Object.keys(preview.huggingface.labelCounts).length} labels:{" "}
                    {Object.entries(preview.huggingface.labelCounts)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 8)
                      .map(([k, v]) => `${k} ${v}`)
                      .join(" · ")}
                    {Object.keys(preview.huggingface.labelCounts).length > 8 ? " …" : ""}
                  </p>
                )}
                {preview.huggingface.preset && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                    <label className="flex cursor-pointer items-center gap-2">
                      <Checkbox checked={createColumn} onCheckedChange={(v) => setCreateColumn(v === true)} />
                      <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                      Create the “{preview.huggingface.preset.smartColumn.name}” Smart Column with “{preview.huggingface.referenceColumn}” as reference labels, using
                    </label>
                    <Select value={presetModel} onValueChange={setPresetModel} disabled={!createColumn}>
                      <SelectTrigger className="h-7 w-44 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(models?.providers ?? []).flatMap((p) =>
                          p.models.map((m) => (
                            <SelectItem key={`${m.provider}:${m.id}`} value={`${m.provider}:${m.id}`} disabled={!m.available}>
                              {m.name} {m.variant}
                            </SelectItem>
                          )),
                        )}
                      </SelectContent>
                    </Select>
                    <span className="text-muted-foreground">Nothing is generated until you run it.</span>
                  </div>
                )}
              </div>
            )}

            {preview.warning && (
              <div className="flex items-start gap-2 border border-warning bg-warning-muted px-3 py-2 text-xs text-warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {preview.warning}
              </div>
            )}

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Columns — uncheck any you don&apos;t want to use as Smart Column source text
              </p>
              <div className="max-h-32 overflow-y-auto rounded-md border border-border">
                {preview.columns.map((c) => (
                  <label key={c.name} className="flex items-center gap-2 border-b border-border px-2 py-1.5 text-sm last:border-b-0">
                    <Checkbox
                      checked={sourceOverrides[c.name] ?? true}
                      onCheckedChange={(v) => setSourceOverrides((s) => ({ ...s, [c.name]: Boolean(v) }))}
                    />
                    <span className="flex-1 truncate">{c.name}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">{c.dataType}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sample</p>
              <div className="max-h-52 overflow-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-surface">
                    <tr>
                      {preview.columns.map((c) => (
                        <th key={c.name} className="border-b border-r border-border px-2 py-1 text-left font-semibold last:border-r-0">
                          {c.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.slice(0, 8).map((row, i) => (
                      <tr key={i}>
                        {preview.columns.map((c) => (
                          <td key={c.name} className="max-w-[10rem] truncate border-b border-r border-border px-2 py-1 last:border-r-0">
                            {String(row[c.name] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={reset}>
                {isHub(preview) ? "Back" : "Choose a different file"}
              </Button>
              <Button onClick={handleConfirm} loading={confirm.isPending} disabled={upload.isPending}>
                <Check className="h-4 w-4" /> Import {preview.rowCount.toLocaleString()} rows
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Modal>
  );
}
