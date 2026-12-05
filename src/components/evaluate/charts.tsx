"use client";

import * as React from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { CalibrationBin } from "@/lib/review-selection/metrics";
import { cn } from "@/lib/utils";

export const SERIES = ["var(--color-chart-1)", "var(--color-chart-3)", "var(--color-chart-4)", "var(--color-chart-2)", "var(--color-chart-5)"];
export const MAX_HIGHLIGHT = SERIES.length;
const CONTEXT = "color-mix(in oklab, var(--color-muted-foreground) 45%, transparent)";

export const tooltipStyle: React.CSSProperties = {
  background: "var(--color-popover)",
  color: "var(--color-popover-foreground)",
  border: "1px solid var(--color-border)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-hover)",
  fontSize: 12,
};
const tick = { fontSize: 10, fill: "var(--color-muted-foreground)" };
const pct = (v: number) => `${Math.round(v * 100)}%`;

export interface CurveSeries {
  key: string;
  name: string;
  points: { x: number; y: number | null }[];
  /** Index into SERIES when highlighted; undefined = grey context line. */
  colorIndex?: number;
  dashed?: boolean;
}

/** Metric-vs-budget lines, straight between measured budgets. Highlighted
 * series are colored by their fixed slot; the rest are thin context. Up to
 * six labelled series, so identity comes from the legend, not end labels. */
export function CurveChart({ series, yLabel, yDomain = [0, 1], yFormat = pct, height = 320 }: { series: CurveSeries[]; yLabel: string; yDomain?: [number, number] | ["auto", "auto"]; yFormat?: (v: number) => string; height?: number }) {
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const data = xs.map((x) => {
    const row: Record<string, number | null> = { x };
    for (const s of series) row[s.key] = s.points.find((p) => p.x === x)?.y ?? null;
    return row;
  });
  // Context first so highlighted lines draw on top.
  const ordered = [...series].sort((a, b) => Number(a.colorIndex !== undefined) - Number(b.colorIndex !== undefined));

  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
        <CartesianGrid stroke="var(--color-border)" strokeOpacity={0.6} vertical={false} />
        <XAxis dataKey="x" type="number" domain={[0, "dataMax"]} ticks={xs} tickFormatter={pct} tick={tick} axisLine={{ stroke: "var(--color-border)" }} tickLine={false} />
        <YAxis domain={yDomain} tickFormatter={yFormat} tick={tick} axisLine={false} tickLine={false} width={44} label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 12, style: { ...tick, textAnchor: "middle" } }} />
        <Tooltip
          contentStyle={tooltipStyle}
          cursor={{ stroke: "var(--color-muted-foreground)", strokeDasharray: "3 3" }}
          labelFormatter={(x) => `Budget ${pct(Number(x))}`}
          formatter={(v, name) => [v === null || v === undefined ? "—" : yFormat(Number(v)), name]}
          itemSorter={(item) => -(Number(item.value) || 0)}
        />
        {ordered.map((s) => {
          const highlighted = s.colorIndex !== undefined;
          return (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.name}
              type="linear"
              stroke={highlighted ? SERIES[s.colorIndex!] : CONTEXT}
              strokeWidth={highlighted ? 2 : 1}
              strokeDasharray={s.dashed ? "5 4" : undefined}
              dot={highlighted ? { r: 3, strokeWidth: 2, stroke: "var(--color-surface)", fill: SERIES[s.colorIndex!] } : false}
              activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--color-surface)" }}
              connectNulls
              isAnimationActive={false}
            />
          );
        })}
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Reliability diagram: mean confidence vs accuracy per bin, one line per
 * annotator, against the diagonal of perfect calibration. */
const MIN_BIN = 5;

export function ReliabilityChart({ annotators, height = 260 }: { annotators: { name: string; bins: CalibrationBin[] }[]; height?: number }) {
  const series: CurveSeries[] = annotators.map((a, i) => ({
    key: `a${i}`,
    name: a.name,
    colorIndex: i < MAX_HIGHLIGHT ? i : undefined,
    // Bins with a handful of records are noise, not calibration.
    points: a.bins.filter((b) => b.count >= MIN_BIN).map((b) => ({ x: Math.round((b.confidence ?? 0) * 1000) / 1000, y: b.accuracy })),
  }));
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const data = xs.map((x) => {
    const row: Record<string, number | null> = { x, ideal: x };
    for (const s of series) row[s.key] = s.points.find((p) => p.x === x)?.y ?? null;
    return row;
  });
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
        <CartesianGrid stroke="var(--color-border)" strokeOpacity={0.6} />
        <XAxis dataKey="x" type="number" domain={[0, 1]} tickFormatter={pct} tick={tick} axisLine={{ stroke: "var(--color-border)" }} tickLine={false} label={{ value: "Confidence (top label)", position: "insideBottom", offset: -2, style: tick }} />
        <YAxis domain={[0, 1]} tickFormatter={pct} tick={tick} axisLine={false} tickLine={false} width={40} />
        <Tooltip contentStyle={tooltipStyle} labelFormatter={(x) => `Confidence ${pct(Number(x))}`} formatter={(v, name) => [v === null ? "—" : pct(Number(v)), name]} />
        <Line dataKey="ideal" name="Perfect calibration" stroke="var(--color-muted-foreground)" strokeDasharray="4 4" strokeWidth={1} dot={false} isAnimationActive={false} />
        {series.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.name}
            stroke={s.colorIndex !== undefined ? SERIES[s.colorIndex] : CONTEXT}
            strokeWidth={2}
            dot={{ r: 3, strokeWidth: 2, stroke: "var(--color-surface)", fill: s.colorIndex !== undefined ? SERIES[s.colorIndex] : CONTEXT }}
            connectNulls
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Legend({ items, className }: { items: { name: string; colorIndex?: number; dashed?: boolean }[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <span
            className="inline-block h-0.5 w-4 rounded-full"
            style={{
              background: i.dashed ? `repeating-linear-gradient(90deg, var(--color-muted-foreground) 0 4px, transparent 4px 7px)` : i.colorIndex !== undefined ? SERIES[i.colorIndex] : CONTEXT,
            }}
          />
          {i.name}
        </li>
      ))}
    </ul>
  );
}

/** Confusion matrix as a single-hue sequential heatmap, row-normalized so
 * each gold class reads as "where did its records go". */
export function ConfusionMatrix({ labels, matrix, maxLabels = 30 }: { labels: string[]; matrix: number[][]; maxLabels?: number }) {
  const [hover, setHover] = React.useState<{ r: number; c: number } | null>(null);
  if (labels.length > maxLabels) {
    // Too many classes to read as a grid: list the largest confusions instead.
    const pairs: { g: string; p: string; n: number; share: number }[] = [];
    matrix.forEach((row, r) => {
      const total = row.reduce((a, b) => a + b, 0);
      row.forEach((n, c) => r !== c && n > 0 && pairs.push({ g: labels[r], p: labels[c], n, share: total ? n / total : 0 }));
    });
    pairs.sort((a, b) => b.n - a.n);
    return (
      <div className="flex flex-col gap-1 text-xs">
        <p className="text-muted-foreground">{labels.length} classes: showing the 15 most frequent confusions (gold → predicted).</p>
        <table className="w-full">
          <tbody>
            {pairs.slice(0, 15).map((p) => (
              <tr key={`${p.g}→${p.p}`} className="border-b border-border/60 last:border-0">
                <td className="py-1 pr-2">{p.g}</td>
                <td className="py-1 pr-2 text-muted-foreground">→ {p.p}</td>
                <td className="py-1 text-right font-mono tabular-nums">{p.n}</td>
                <td className="w-12 py-1 text-right font-mono tabular-nums text-muted-foreground">{pct(p.share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const rowTotals = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-[2px] text-[11px]">
        <thead>
          <tr>
            <th className="p-1 text-left font-normal text-muted-foreground">gold ↓ / predicted →</th>
            {labels.map((l, c) => (
              <th key={l} className={cn("max-w-16 truncate p-1 font-normal text-muted-foreground", hover?.c === c && "text-foreground")} title={l}>
                <span className="block max-w-16 truncate">{l}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, r) => (
            <tr key={labels[r]}>
              <th className={cn("max-w-32 truncate p-1 text-left font-normal text-muted-foreground", hover?.r === r && "text-foreground")} title={labels[r]}>
                {labels[r]}
              </th>
              {row.map((n, c) => {
                const share = rowTotals[r] ? n / rowTotals[r] : 0;
                return (
                  <td
                    key={c}
                    onMouseEnter={() => setHover({ r, c })}
                    onMouseLeave={() => setHover(null)}
                    title={`gold ${labels[r]} → predicted ${labels[c]}: ${n} (${pct(share)} of ${labels[r]})`}
                    className={cn("h-8 min-w-10 rounded-[4px] text-center font-mono tabular-nums", r === c && "ring-1 ring-inset ring-foreground/20")}
                    style={{ background: n ? `color-mix(in oklab, var(--color-chart-3) ${Math.round(12 + share * 80)}%, transparent)` : "var(--color-muted)" }}
                  >
                    <span className={share > 0.55 ? "text-background" : "text-foreground"}>{n || ""}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
