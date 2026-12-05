"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Database, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineSpinner } from "@/components/ui/states";
import { apiPost } from "@/lib/api-client";
import { BENCHMARK_PRESETS, type BenchmarkPreset } from "@/lib/huggingface/presets";
import { useHubInspect } from "@/hooks/use-research";
import type { UploadPreview } from "@/hooks/use-datasets";
import { cn } from "@/lib/utils";

export interface HubPreview extends UploadPreview {
  huggingface: {
    dataset: string;
    config: string;
    split: string;
    sourceRows: number;
    kept: number;
    labelCounts: Record<string, number>;
    referenceColumn: string | null;
    nonSourceColumns: string[];
    preset: { id: string; name: string; knownOverlap: BenchmarkPreset["knownOverlap"]; smartColumn: BenchmarkPreset["smartColumn"] } | null;
  };
}

/** Pulls a labeled split from the Hugging Face Hub, samples it with a seed
 * (stratified by label), and hands back an upload-style preview. */
export function HubImportPanel({ workspaceId, onPreview }: { workspaceId: string; onPreview: (p: HubPreview) => void }) {
  const [mode, setMode] = React.useState<"preset" | "custom">("preset");
  const [presetId, setPresetId] = React.useState(BENCHMARK_PRESETS[0].id);
  const preset = BENCHMARK_PRESETS.find((p) => p.id === presetId)!;
  const [limit, setLimit] = React.useState(preset.defaultLimit);
  const [seed, setSeed] = React.useState(0);
  const [subset, setSubset] = React.useState<string>("");
  const [loading, setLoading] = React.useState(false);

  // Custom dataset
  const [query, setQuery] = React.useState("");
  const [inspected, setInspected] = React.useState<string | null>(null);
  const inspect = useHubInspect(inspected);
  const [splitKey, setSplitKey] = React.useState("");
  const [textCols, setTextCols] = React.useState<string[]>([]);
  const [labelCol, setLabelCol] = React.useState<string>("__none__");
  const splits = inspect.data?.splits ?? [];
  const split = splits.find((s) => `${s.config}/${s.split}` === splitKey) ?? splits[0];

  React.useEffect(() => setLimit(preset.defaultLimit), [preset.defaultLimit]);
  React.useEffect(() => {
    if (!split) return;
    setSplitKey(`${split.config}/${split.split}`);
    setTextCols(split.features.filter((f) => f.type === "string").slice(0, 1).map((f) => f.name));
    setLabelCol(split.features.find((f) => f.type === "ClassLabel")?.name ?? "__none__");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspect.data]);

  async function run() {
    setLoading(true);
    try {
      const subsetLabels = subset
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const body =
        mode === "preset"
          ? { workspaceId, preset: presetId, limit, seed, labelSubset: subsetLabels.length ? subsetLabels : undefined }
          : {
              workspaceId,
              dataset: inspected,
              config: split!.config,
              split: split!.split,
              textColumns: textCols,
              labelColumn: labelCol === "__none__" ? null : labelCol,
              limit,
              seed,
            };
      onPreview(await apiPost<HubPreview>("/api/imports/huggingface", body));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import from Hugging Face failed.");
    } finally {
      setLoading(false);
    }
  }

  const presetOptions = Object.keys(preset.smartColumn.options);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-xs font-medium">
        {(
          [
            { v: "preset", label: "Benchmark presets" },
            { v: "custom", label: "Any public dataset" },
          ] as const
        ).map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => setMode(o.v)}
            className={cn("rounded-lg px-3 py-1.5 transition-colors", mode === o.v ? "bg-surface text-foreground shadow-flat-sm" : "text-muted-foreground hover:text-foreground")}
          >
            {o.label}
          </button>
        ))}
      </div>

      {mode === "preset" ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {BENCHMARK_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPresetId(p.id)}
                className={cn(
                  "flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors",
                  p.id === presetId ? "border-foreground/40 bg-muted/60" : "border-border hover:border-foreground/20",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{p.name}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{Object.keys(p.smartColumn.options).length} labels</span>
                </span>
                <span className="line-clamp-2 text-[11px] text-muted-foreground">{p.description}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            <a href={preset.url} target="_blank" rel="noreferrer" className="font-mono text-primary underline-offset-4 hover:underline">
              {preset.hub.dataset}
            </a>{" "}
            · {preset.hub.split} split · {preset.license}. Creates a “{preset.smartColumn.name}” column: “{preset.smartColumn.question}”
          </p>
          {preset.knownOverlap.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-muted/40 px-3 py-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              <span>
                <span className="font-semibold">Possible contamination.</span> {preset.knownOverlap.map((o) => `${o.model}: ${o.note}`).join(" ")} Scores for that model
                may be inflated.
              </span>
            </div>
          )}
          {presetOptions.length > 6 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hf-subset">Label subset (optional)</Label>
              <Input
                id="hf-subset"
                value={subset}
                onChange={(e) => setSubset(e.target.value)}
                placeholder={`Comma-separated, e.g. ${presetOptions.slice(0, 3).join(", ")}`}
                className="text-xs"
              />
              <p className="text-[11px] text-muted-foreground">Keep only rows with these labels, for label-cardinality studies (K = 2, 5, 10, …).</p>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim()) setInspected(query.trim());
            }}
          >
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="owner/dataset, e.g. fancyzhx/ag_news" className="font-mono text-xs" />
            <Button type="submit" variant="outline" disabled={!query.trim()}>
              <Search className="h-3.5 w-3.5" /> Inspect
            </Button>
          </form>
          {inspect.isFetching && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <InlineSpinner /> Reading the dataset card…
            </p>
          )}
          {inspect.isError && <p className="text-xs text-danger">{inspect.error instanceof Error ? inspect.error.message : "Couldn't read that dataset."}</p>}
          {split && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label>Split</Label>
                <Select value={splitKey} onValueChange={setSplitKey}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {splits.map((s) => (
                      <SelectItem key={`${s.config}/${s.split}`} value={`${s.config}/${s.split}`}>
                        {s.config} / {s.split} · {s.rows.toLocaleString()} rows
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label>Text columns</Label>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2">
                    {split.features.map((f) => (
                      <label key={f.name} className="flex items-center gap-2 text-xs">
                        <Checkbox checked={textCols.includes(f.name)} onCheckedChange={(v) => setTextCols((c) => (v === true ? [...c, f.name] : c.filter((x) => x !== f.name)))} />
                        <span className="flex-1 truncate">{f.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{f.type}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Label column</Label>
                  <Select value={labelCol} onValueChange={setLabelCol}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">None</SelectItem>
                      {split.features
                        .filter((f) => !textCols.includes(f.name))
                        .map((f) => (
                          <SelectItem key={f.name} value={f.name}>
                            {f.name} {f.classNames ? `· ${f.classNames.length} classes` : ""}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">ClassLabel ids are converted to their names. Rows without a label are dropped.</p>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
        <div className="flex w-32 flex-col gap-1.5">
          <Label htmlFor="hf-limit">Rows</Label>
          <Input id="hf-limit" type="number" min={1} max={50000} value={limit} onChange={(e) => setLimit(Math.max(1, Math.min(50000, Number(e.target.value) || 1)))} />
        </div>
        <div className="flex w-24 flex-col gap-1.5">
          <Label htmlFor="hf-seed">Seed</Label>
          <Input id="hf-seed" type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))} />
        </div>
        <p className="min-w-40 flex-1 text-[11px] text-muted-foreground">Sampled with this seed, stratified by label, so a study can re-create the exact same rows.</p>
        <Button onClick={run} loading={loading} disabled={mode === "custom" && (!split || textCols.length === 0)}>
          {!loading && <Database className="h-4 w-4" />} Fetch preview
        </Button>
      </div>
      {mode === "preset" && (
        <p className="text-[11px] text-muted-foreground">
          <Badge tone="muted">Tip</Badge> For a paper, keep the seed and row count fixed across every model you compare.
        </p>
      )}
    </div>
  );
}
