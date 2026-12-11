/**
 * HallPass — turning the discovery queries' rows into {@link GameMetrics}.
 *
 * Pure and free of `server-only`, like `hogql-rows.ts`, so the mapping is
 * tested without PostHog. The queries themselves are in `metrics.ts`.
 *
 * Rows arrive NAMED (through `hogqlNamed`), and every number goes through
 * `toCount`, so a column the query did not select reads as 0 rather than as
 * `undefined` or `NaN`. A row without a slug is dropped: it cannot be joined to
 * a game.
 */

import { toCount, toText } from "../hogql-rows";
import type { GameMetrics } from "./score";

export type CountsRow = {
  slug?: unknown;
  plays_7d?: unknown;
  devices_7d?: unknown;
  recent_72h?: unknown;
  prior_72h?: unknown;
};

export type ReturningRow = { slug?: unknown; returning?: unknown };

export function toGameMetrics(counts: readonly CountsRow[], returning: readonly ReturningRow[]): GameMetrics[] {
  const back = new Map<string, number>();
  for (const row of returning) {
    const slug = toText(row.slug);
    if (slug) back.set(slug, toCount(row.returning));
  }
  const out: GameMetrics[] = [];
  for (const row of counts) {
    const slug = toText(row.slug);
    if (!slug) continue;
    const devices7d = toCount(row.devices_7d);
    out.push({
      slug,
      plays7d: toCount(row.plays_7d),
      devices7d,
      recent72h: toCount(row.recent_72h),
      prior72h: toCount(row.prior_72h),
      // Never more than the devices it is a share of.
      returning7d: Math.min(devices7d, back.get(slug) ?? 0),
    });
  }
  return out;
}
