/**
 * Discovery score over time for the top few games — one line each.
 *
 * Client-only for the same reason as every `_charts` component (Recharts
 * measures the DOM), and built from the same primitives so it reads as part of
 * that set. Scores are already 0–1, so the axis is fixed at that range and two
 * runs of the page are comparable at a glance.
 */

"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltip, GRID, PALETTE, Placeholder, TICK, useMounted } from "../../_charts/_shared";

export function ScoreHistory({
  rows,
  series,
}: {
  /** One row per run: `{ at: label, [slug]: score }`. */
  rows: Record<string, string | number>[];
  series: { slug: string; title: string }[];
}) {
  const mounted = useMounted();
  if (!mounted) return <Placeholder className="h-64" />;

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
          <XAxis dataKey="at" tick={{ fill: TICK, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={32} />
          <YAxis domain={[0, 1]} tick={{ fill: TICK, fontSize: 11 }} tickLine={false} axisLine={false} />
          <Tooltip content={<ChartTooltip />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s, i) => (
            <Line
              key={s.slug}
              type="monotone"
              dataKey={s.slug}
              name={s.title}
              stroke={PALETTE[i % PALETTE.length]}
              strokeWidth={2}
              dot={false}
              connectNulls
              activeDot={{ r: 3, strokeWidth: 0 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
