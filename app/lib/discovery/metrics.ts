/**
 * HallPass — measuring what the discovery score reads, from PostHog.
 *
 * `server-only`: it carries the PostHog read credentials, through the shared
 * transport in `stats.ts`. Two HogQL queries, mapped by `metrics-rows.ts`. It
 * decides nothing; `score.ts` does.
 *
 * ── ORGANIC PLAYS ONLY ─────────────────────────────────────────────────────
 * Both queries skip `game_started` events whose `entry_source` is `featured`
 * (`app/lib/play-source.ts`). An event from before that property existed has
 * no value, which HogQL reads as `''`, so the history counts as organic — the
 * best that can be said of it, and true of everything but banner plays.
 *
 * ── DEVICES ────────────────────────────────────────────────────────────────
 * "A device" is a PostHog `distinct_id`, the same unit the alerts count as a
 * player. It is per browser until sign-in, so it over-counts a person who plays
 * on two machines, and that is acceptable: the thing being guarded against is
 * one person (or one class) inflating a game, which distinct ids do catch.
 *
 * ── FAILURE IS REPORTED ────────────────────────────────────────────────────
 * Like `alerts/metrics.ts`, and for the same reason: if this degraded to empty
 * rows, the engine would see a catalogue nobody plays and simply keep the
 * current game, hour after hour, looking healthy. So it answers
 * `{ ok: false }`, the route turns that into a 503, and the scheduled run goes
 * red.
 */

import "server-only";
import { hogqlNamed, isStatsConfigured } from "@/app/lib/stats";
import { type CountsRow, type ReturningRow, toGameMetrics } from "./metrics-rows";
import type { GameMetrics } from "./score";

const ORGANIC = `
  event = 'game_started'
  AND properties.game_slug != ''
  AND coalesce(toString(properties.entry_source), '') != 'featured'
`;

/**
 * Plays, devices and the two growth windows, in one scan of the last ten days.
 * The prior window is hours 168–240 ago: the same 72 hours a week earlier.
 */
const COUNTS_SQL = `
  SELECT
    toString(properties.game_slug) AS slug,
    countIf(timestamp >= now() - INTERVAL 7 DAY) AS plays_7d,
    count(DISTINCT if(timestamp >= now() - INTERVAL 7 DAY, distinct_id, NULL)) AS devices_7d,
    countIf(timestamp >= now() - INTERVAL 72 HOUR) AS recent_72h,
    countIf(timestamp >= now() - INTERVAL 240 HOUR AND timestamp < now() - INTERVAL 168 HOUR) AS prior_72h
  FROM events
  WHERE ${ORGANIC}
    AND timestamp >= now() - INTERVAL 240 HOUR
  GROUP BY slug
`;

/** Devices that played a game on two or more separate days this week. */
const RETURNING_SQL = `
  SELECT slug, count() AS returning
  FROM (
    SELECT toString(properties.game_slug) AS slug, distinct_id, count(DISTINCT toDate(timestamp)) AS days
    FROM events
    WHERE ${ORGANIC}
      AND timestamp >= now() - INTERVAL 7 DAY
    GROUP BY slug, distinct_id
  )
  WHERE days >= 2
  GROUP BY slug
`;

export type MetricsResult =
  | { ok: true; metrics: GameMetrics[] }
  | { ok: false; reason: string; configured: boolean };

export async function getDiscoveryMetrics(): Promise<MetricsResult> {
  if (!isStatsConfigured()) {
    return { ok: false, configured: false, reason: "PostHog reading is not configured (POSTHOG_PERSONAL_API_KEY)." };
  }
  try {
    const [counts, returning] = await Promise.all([
      hogqlNamed<CountsRow>(COUNTS_SQL, "discovery-counts"),
      hogqlNamed<ReturningRow>(RETURNING_SQL, "discovery-returning"),
    ]);
    return { ok: true, metrics: toGameMetrics(counts, returning) };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      reason: `PostHog query failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
