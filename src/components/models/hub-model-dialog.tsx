"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, Cpu, Download, Heart, Search, Server } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Label, FieldHint } from "@/components/ui/input";
import { InlineSpinner } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { useAddHubModel, useHubModelSearch } from "@/hooks/use-hub-models";
import { layaExtraModelsEntry, type HubModelDto, type HubSearchResult } from "@/lib/decision-models/catalog";

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** Search the Hugging Face Hub for System One models and add one. The
 * server only returns, and only accepts, repos tagged `system-one`. */
export function HubModelDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (model: HubModelDto) => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Add a model from Hugging Face"
      description="Only System One models are listed: repos tagged “system-one” on the Hub, such as Laya and its fine-tunes."
    >
      {/* Mounted only while open, so every opening starts a fresh search. */}
      <HubModelSearch
        onAdded={(m) => {
          onAdded?.(m);
          onOpenChange(false);
        }}
      />
    </Modal>
  );
}

function HubModelSearch({ onAdded }: { onAdded: (model: HubModelDto) => void }) {
  const [query, setQuery] = React.useState("");
  const debounced = useDebounced(query.trim(), 300);
  const search = useHubModelSearch(debounced);
  const [selected, setSelected] = React.useState<HubSearchResult | null>(null);
  const results = search.data?.results ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or paste a repo id, e.g. laya, 2nugu/laya-ko"
          className="pl-9"
          spellCheck={false}
          aria-label="Search Hugging Face"
        />
        {search.isFetching && <InlineSpinner className="absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>

      {search.isError ? (
        <p className="rounded-xl border border-danger/30 bg-danger-muted px-3 py-2 text-sm text-danger">
          {search.error instanceof Error ? search.error.message : "Couldn't search Hugging Face."}
        </p>
      ) : !search.data && search.isLoading ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <InlineSpinner /> Searching Hugging Face…
        </p>
      ) : results.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No System One models match “{debounced}”. A repo only shows up here once its owner tags it <code className="font-mono">system-one</code>.
        </p>
      ) : (
        <ul className="flex max-h-[46vh] flex-col divide-y divide-border overflow-y-auto rounded-xl border border-border">
          {results.map((r) => (
            <li key={r.repoId}>
              <ResultRow result={r} selected={selected?.repoId === r.repoId} onSelect={() => setSelected(r)} />
              {selected?.repoId === r.repoId && !r.added && (
                <AddForm
                  result={r}
                  onAdded={(m) => {
                    toast.success(`${m.repoId} added.`);
                    onAdded(m);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ResultRow({ result: r, selected, onSelect }: { result: HubSearchResult; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={r.added}
      className={cn(
        "flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors disabled:cursor-default",
        selected ? "bg-muted" : "hover:bg-muted/50",
      )}
      aria-expanded={selected}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {r.runtime === "laya" ? <Cpu className="h-4 w-4" /> : <Server className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-sm font-medium">{r.repoId}</span>
          {r.family && <Badge tone="primary">{r.family}</Badge>}
          {r.gated && <Badge tone="warning">Gated</Badge>}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span>{r.runtime === "laya" ? "Runs on your laya-serve" : "Needs its own server"}</span>
          {r.pipelineTag && <span>{r.pipelineTag}</span>}
          <span className="flex items-center gap-1">
            <Download className="h-3 w-3" /> {compact.format(r.downloads)}
          </span>
          <span className="flex items-center gap-1">
            <Heart className="h-3 w-3" /> {compact.format(r.likes)}
          </span>
        </span>
      </span>
      {r.added && (
        <Badge tone="success" className="shrink-0">
          <Check className="h-3 w-3" /> Added
        </Badge>
      )}
    </button>
  );
}

function AddForm({ result: r, onAdded }: { result: HubSearchResult; onAdded: (m: HubModelDto) => void }) {
  const add = useAddHubModel();
  const [baseUrl, setBaseUrl] = React.useState("");
  const [apiKey, setApiKey] = React.useState("");
  const needsServer = r.runtime === "endpoint";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // The dialog is portalled, but React still bubbles to any form around it.
    e.stopPropagation();
    try {
      const { model } = await add.mutateAsync({ repoId: r.repoId, baseUrl: needsServer ? baseUrl : undefined, apiKey: needsServer ? apiKey : undefined });
      onAdded(model);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't add the model.");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-border bg-muted/40 px-3 py-3">
      {needsServer ? (
        <>
          <p className="text-xs text-muted-foreground">
            IntelligiXL talks to models over the System One API (<code className="font-mono">POST /v1/systemone</code>). Start a server for this
            checkpoint, then enter its URL. Kev-style checkpoints run with{" "}
            <code className="font-mono">python -m kev.serve --run {r.repoId}</code>; other families document their server on the model card.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hub-base-url">Server URL</Label>
              <Input
                id="hub-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://localhost:8009"
                className="font-mono text-xs"
                spellCheck={false}
                autoComplete="off"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hub-api-key">API key (optional)</Label>
              <Input
                id="hub-api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Only if the server wants one"
                className="font-mono text-xs"
                autoComplete="off"
              />
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            laya-serve only serves fine-tunes its operator registers. Add this entry to its <code className="font-mono">LAYA_EXTRA_MODELS</code> JSON
            object and restart it:
          </p>
          <code className="block overflow-x-auto whitespace-nowrap rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] text-foreground/80">
            {"{"}
            {layaExtraModelsEntry(r.repoId)}
            {"}"}
          </code>
          <FieldHint>The checkpoint downloads from Hugging Face on its first request, so raise the timeout under Advanced for the first run.</FieldHint>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <a
          href={`https://huggingface.co/${r.repoId}`}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-primary underline-offset-4 hover:underline"
        >
          Model card →
        </a>
        <Button type="submit" size="sm" loading={add.isPending} disabled={needsServer && !baseUrl.trim()}>
          Add {r.repoId.split("/").pop()}
        </Button>
      </div>
    </form>
  );
}
