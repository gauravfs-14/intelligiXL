"use client";

import * as React from "react";
import { Gauge } from "lucide-react";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EvaluationResponse } from "@/hooks/use-research";
import { ConfusionMatrix, Legend, MAX_HIGHLIGHT, ReliabilityChart } from "./charts";
import { cn } from "@/lib/utils";

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`);
const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? "—" : v.toFixed(d));

export function QualitySection({ evaluation }: { evaluation: EvaluationResponse }) {
  const { summary } = evaluation;
  const scored = summary.annotators.filter((a) => a.quality);
  const [focus, setFocus] = React.useState(0);
  const focused = scored[Math.min(focus, scored.length - 1)];
  const best = (f: (q: NonNullable<(typeof scored)[number]["quality"]>) => number, higher = true) => {
    const vals = scored.map((a) => f(a.quality!));
    return higher ? Math.max(...vals) : Math.min(...vals);
  };

  if (!scored.length) {
    return (
      <Panel>
        <PanelBody className="text-sm text-muted-foreground">No rows have both an answer and a reference label yet.</PanelBody>
      </Panel>
    );
  }

  const cols = [
    { k: "accuracy", label: "Accuracy", f: (q: NonNullable<(typeof scored)[number]["quality"]>) => q.accuracy, fmt: pct, higher: true },
    { k: "macroF1", label: "Macro-F1", f: (q: NonNullable<(typeof scored)[number]["quality"]>) => q.macroF1, fmt: pct, higher: true },
    { k: "ece", label: "ECE", f: (q: NonNullable<(typeof scored)[number]["quality"]>) => q.ece, fmt: (v: number) => num(v), higher: false },
    { k: "brier", label: "Brier", f: (q: NonNullable<(typeof scored)[number]["quality"]>) => q.brier, fmt: (v: number) => num(v), higher: false },
    { k: "nll", label: "NLL", f: (q: NonNullable<(typeof scored)[number]["quality"]>) => q.nll, fmt: (v: number) => num(v), higher: false },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader>
          <PanelTitle className="flex items-center gap-2">
            <Gauge className="h-3.5 w-3.5 text-muted-foreground" /> Annotation quality
          </PanelTitle>
          <span className="text-xs text-muted-foreground">against “{summary.referenceColumn}”</span>
        </PanelHeader>
        <PanelBody className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Model</th>
                <th className="px-3 py-2 text-right font-medium">Scored</th>
                <th className="px-3 py-2 text-right font-medium">Errors</th>
                {cols.map((c) => (
                  <th key={c.k} className="px-3 py-2 text-right font-medium" title={c.higher ? "Higher is better" : "Lower is better"}>
                    {c.label} {c.higher ? "↑" : "↓"}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scored.map((a, i) => (
                <tr key={a.ref} className={cn("border-b border-border/60 last:border-0", i === focus && "bg-muted/40")}>
                  <td className="px-4 py-2">
                    <button type="button" className="font-medium hover:underline" onClick={() => setFocus(i)}>
                      {a.model}
                    </button>
                    {a.ref === "column" && <span className="ml-2 text-[11px] text-muted-foreground">primary</span>}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{a.scored.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{a.quality!.errors.toLocaleString()}</td>
                  {cols.map((c) => {
                    const v = c.f(a.quality!);
                    const isBest = scored.length > 1 && v === best(c.f, c.higher);
                    return (
                      <td key={c.k} className={cn("px-3 py-2 text-right font-mono tabular-nums", isBest && "font-semibold text-foreground")}>
                        {c.fmt(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </PanelBody>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader>
            <PanelTitle>Calibration</PanelTitle>
            <span className="text-xs text-muted-foreground">accuracy per confidence bin · bins with ≥5 records</span>
          </PanelHeader>
          <PanelBody className="flex flex-col gap-2">
            <ReliabilityChart annotators={scored.map((a) => ({ name: a.model, bins: a.quality!.reliability }))} />
            <Legend
              items={[
                ...scored.map((a, i) => ({ name: a.model, colorIndex: i < MAX_HIGHLIGHT ? i : undefined })),
                { name: "Perfect calibration", dashed: true },
              ]}
            />
          </PanelBody>
        </Panel>

        <Panel>
          <PanelHeader>
            <PanelTitle>Confusions</PanelTitle>
            {scored.length > 1 && (
              <Select value={String(focus)} onValueChange={(v) => setFocus(Number(v))}>
                <SelectTrigger className="h-7 w-44 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {scored.map((a, i) => (
                    <SelectItem key={a.ref} value={String(i)}>
                      {a.model}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </PanelHeader>
          <PanelBody>{focused && <ConfusionMatrix labels={summary.labels} matrix={focused.quality!.confusion} />}</PanelBody>
        </Panel>
      </div>

      {summary.agreement.length > 0 && (
        <Panel>
          <PanelHeader>
            <PanelTitle>Agreement between models</PanelTitle>
          </PanelHeader>
          <PanelBody className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Pair</th>
                  <th className="px-3 py-2 text-right font-medium">Rows</th>
                  <th className="px-3 py-2 text-right font-medium">Agree</th>
                  <th className="px-3 py-2 text-right font-medium">Cohen&apos;s κ</th>
                  <th className="px-3 py-2 text-right font-medium">Mean JSD</th>
                  <th className="px-3 py-2 text-right font-medium" title="Accuracy on rows where the two agree">Acc. when agree</th>
                  <th className="px-3 py-2 text-right font-medium" title="Share of disagreements where one of the two is right">One right when disagree</th>
                  <th className="px-3 py-2 text-right font-medium" title="When both are wrong, how often they pick the same wrong label">Same mistake</th>
                </tr>
              </thead>
              <tbody>
                {summary.agreement.map((p) => (
                  <tr key={`${p.a}|${p.b}`} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2">
                      {p.a} <span className="text-muted-foreground">×</span> {p.b}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{p.n.toLocaleString()}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{pct(p.agreement)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{num(p.kappa)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{num(p.meanJsd)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{pct(p.accuracyWhenAgree)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{pct(p.accuracyWhenDisagree)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{pct(p.sharedErrorRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </PanelBody>
        </Panel>
      )}

      {focused && (
        <details className="group rounded-lg border border-border bg-surface">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Per-class metrics · {focused.model}</summary>
          <div className="max-h-96 overflow-auto border-t border-border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface">
                <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Label</th>
                  <th className="px-3 py-2 text-right font-medium">Gold</th>
                  <th className="px-3 py-2 text-right font-medium">Predicted</th>
                  <th className="px-3 py-2 text-right font-medium">Precision</th>
                  <th className="px-3 py-2 text-right font-medium">Recall</th>
                  <th className="px-3 py-2 text-right font-medium">F1</th>
                </tr>
              </thead>
              <tbody>
                {focused.quality!.perClass.map((c) => (
                  <tr key={c.label} className="border-t border-border/60">
                    <td className="px-4 py-1.5">{c.label}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{c.support}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{c.predicted}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{pct(c.precision)}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{pct(c.recall)}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{pct(c.f1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
