/**
 * HallPass — one run of the featured-game engine.
 *
 * Measure (`metrics.ts`) → score (`score.ts`) → select (`select.ts`) → apply.
 * Run hourly by `.github/workflows/discovery.yml` through
 * `POST /api/v1/admin/discovery`; nothing on a serverless deployment wakes up
 * by itself (the alerts make the same point).
 *
 * Its dependencies are passed in, so the whole run — including what it writes
 * and what it expires — is tested with fakes (`engine.test.ts`); the route
 * binds the real ones.
 *
 * ── APPLYING A CHANGE ──────────────────────────────────────────────────────
 * The engine features a game the same way the curation page does —
 * `setFeaturedGame`, then expire the catalogue and regenerate the homepage and
 * both games' pages — so there is ONE featured flag, read by every surface as
 * before, and the dashboard's picker and the engine cannot disagree about which
 * game is featured. `featured_state` records only who put it there and when.
 *
 * A game featured by hand, outside the engine and with no pin, is ADOPTED: the
 * engine records it as its own pick from now, and the normal brakes apply.
 *
 * ── PUBLISHING ─────────────────────────────────────────────────────────────
 * Every run is stored for the dashboard. Only some are handed to the public
 * pages — when the featured game changes, or every {@link PUBLISH_INTERVAL_MS}
 * — because each hand-off regenerates the prerendered homepage (`signals.ts`).
 *
 * ── DRY RUN ────────────────────────────────────────────────────────────────
 * Measures, scores and selects, and writes and expires nothing. The dashboard's
 * "preview" and `workflow_dispatch` with `dry_run` both use it.
 */

import type { Game } from "../games";
import type { MetricsResult } from "./metrics";
import { type GameScore, scoreGames } from "./score";
import { type FeaturedState, type SelectionReason, pinActive, selectFeatured } from "./select";
import type { DiscoveryStore } from "./store";

/** How often, at most, fresh scores are handed to the public pages. */
export const PUBLISH_INTERVAL_MS = 6 * 60 * 60_000;

export type EngineDeps = {
  /** The PUBLIC catalogue (`resolveGames`): staged games never reach the engine. */
  games(): Promise<Game[]>;
  metrics(): Promise<MetricsResult>;
  /** The public play counts, for the discovery signal. */
  lifetimePlays(): Promise<Record<string, number>>;
  store: Pick<DiscoveryStore, "getState" | "setState" | "recordRun" | "lastPublishedAt">;
  /** Make `slug` the one featured game (`setFeaturedGame`). */
  feature(slug: string): Promise<void>;
  /** Expire what a change shows on. Called only after the writes succeed. */
  revalidate(change: { featured: { from: string | null; to: string } | null; published: boolean }): void;
  now(): Date;
};

/** A game's line in the run report, small enough for a CI log. */
export type ReportLine = { slug: string; score: number; eligible: boolean };

export type RunReport =
  | {
      ok: true;
      dryRun: boolean;
      /** Featured before the run. */
      previous: string | null;
      /** Featured after the run (what it would be, on a dry run). */
      featured: string | null;
      changed: boolean;
      reason: SelectionReason;
      leader: string | null;
      published: boolean;
      /** The best few games, for the log. */
      top: ReportLine[];
      scores: GameScore[];
    }
  | { ok: false; reason: string; configured: boolean };

const TOP_IN_REPORT = 8;

export async function runDiscovery(deps: EngineDeps, { dryRun = false } = {}): Promise<RunReport> {
  const [games, measured, lifetime, state, lastPublished] = await Promise.all([
    deps.games(),
    deps.metrics(),
    deps.lifetimePlays(),
    deps.store.getState(),
    deps.store.lastPublishedAt(),
  ]);
  if (!measured.ok) return measured;

  const now = deps.now();
  const scores = scoreGames(games, measured.metrics, lifetime);
  const current = games.find((g) => g.isFeatured)?.slug ?? null;
  const selection = selectFeatured({ scores, current, state, now });

  const published =
    selection.changed ||
    lastPublished === null ||
    now.getTime() - lastPublished.getTime() >= PUBLISH_INTERVAL_MS;

  if (!dryRun) {
    if (selection.changed && selection.slug) {
      await deps.feature(selection.slug);
      await deps.store.setState({ slug: selection.slug, source: "engine", pinnedUntil: null, setBy: null });
    } else if (current && needsAdopting(state, current, now)) {
      await deps.store.setState({ slug: current, source: "engine", pinnedUntil: null, setBy: null });
    }
    await deps.store.recordRun({
      featuredSlug: selection.slug,
      leaderSlug: selection.leader,
      changed: selection.changed,
      reason: selection.reason,
      published,
      scores,
    });
    deps.revalidate({
      featured: selection.changed && selection.slug ? { from: current, to: selection.slug } : null,
      published,
    });
  }

  return {
    ok: true,
    dryRun,
    previous: current,
    featured: selection.slug,
    changed: selection.changed,
    reason: selection.reason,
    leader: selection.leader,
    published: dryRun ? false : published,
    top: scores.slice(0, TOP_IN_REPORT).map((s) => ({
      slug: s.slug,
      score: Math.round(s.score * 1000) / 1000,
      eligible: s.eligible,
    })),
    scores,
  };
}

/**
 * Should the engine take ownership of the game that is featured now? Yes when
 * it has no record of it (first run, or a flag changed by hand) and when a
 * manual pin on it has ended. Not while a pin on it is in force.
 *
 * An adopted game's tenure counts from the adoption (the store keeps `since`
 * only when the slug is unchanged, which an expired pin's is). Its true start
 * is unknown, and a stray hand-set flag being held for twelve hours is the
 * cautious reading; the run that adopts it has already given a clear
 * challenger the chance to replace it (`select.ts` treats an unknown start as
 * long enough).
 */
function needsAdopting(state: FeaturedState | null, current: string, now: Date): boolean {
  if (!state || state.slug !== current) return true;
  return state.source === "manual" && !pinActive(state, now);
}
