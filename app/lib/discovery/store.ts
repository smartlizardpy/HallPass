import type { NeonQueryFunction } from "@neondatabase/serverless";
import type { GameScore } from "./score";
import type { FeaturedState, SelectionReason } from "./select";

/**
 * HallPass — the featured-game engine's tables (`featured_state`,
 * `discovery_runs`; DDL in `./schema.sql`).
 *
 * A factory over the tagged-template `sql`, free of `server-only`, so it is
 * unit-tested with a fake template exactly like `play-totals/store.ts`. The
 * live instance is bound in `./index.ts`.
 */

/** How long a run's breakdown is kept for the dashboard. */
export const RUN_RETENTION_DAYS = 30;

export type RunRecord = {
  featuredSlug: string | null;
  leaderSlug: string | null;
  changed: boolean;
  reason: SelectionReason;
  published: boolean;
  scores: GameScore[];
};

export type StoredRun = RunRecord & { id: number; ranAt: Date };

/** One game's score in one run, for the dashboard's history chart. */
export type ScorePoint = { ranAt: Date; slug: string; score: number };

const toDate = (v: unknown): Date | null => {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

function toRun(row: Record<string, unknown>): StoredRun {
  return {
    id: Number(row.id),
    ranAt: toDate(row.ran_at) ?? new Date(0),
    featuredSlug: row.featured_slug ? String(row.featured_slug) : null,
    leaderSlug: row.leader_slug ? String(row.leader_slug) : null,
    changed: Boolean(row.changed),
    reason: String(row.reason) as SelectionReason,
    published: Boolean(row.published),
    scores: Array.isArray(row.scores) ? (row.scores as GameScore[]) : [],
  };
}

export function createDiscoveryStore(sql: NeonQueryFunction<false, false>) {
  return {
    /** Who featured the current game, or `null` before the first write. */
    async getState(): Promise<FeaturedState | null> {
      const rows = await sql`
        SELECT slug, source, since, pinned_until, set_by FROM featured_state WHERE id = 1
      `;
      const row = rows[0];
      if (!row) return null;
      const since = toDate(row.since);
      if (!since || (row.source !== "engine" && row.source !== "manual")) return null;
      return {
        slug: String(row.slug),
        source: row.source,
        since,
        pinnedUntil: row.source === "manual" ? toDate(row.pinned_until) : null,
        setBy: row.set_by ? String(row.set_by) : null,
      };
    },

    /**
     * Record who features `slug` now. `since` restarts only when the GAME
     * changes: pinning the game that is already up, or the engine confirming
     * it, does not reset how long it has been featured.
     */
    async setState({
      slug,
      source,
      pinnedUntil,
      setBy,
    }: {
      slug: string;
      source: "engine" | "manual";
      pinnedUntil: Date | null;
      setBy: string | null;
    }): Promise<void> {
      const until = source === "manual" && pinnedUntil ? pinnedUntil.toISOString() : null;
      await sql`
        INSERT INTO featured_state (id, slug, source, since, pinned_until, set_by)
        VALUES (1, ${slug}, ${source}, now(), ${until}, ${setBy})
        ON CONFLICT (id) DO UPDATE SET
          since        = CASE WHEN featured_state.slug = EXCLUDED.slug
                              THEN featured_state.since ELSE EXCLUDED.since END,
          slug         = EXCLUDED.slug,
          source       = EXCLUDED.source,
          pinned_until = EXCLUDED.pinned_until,
          set_by       = EXCLUDED.set_by,
          updated_at   = now()
      `;
    },

    /** Store one run, and prune runs past {@link RUN_RETENTION_DAYS}. */
    async recordRun(run: RunRecord): Promise<void> {
      await sql`
        INSERT INTO discovery_runs (featured_slug, leader_slug, changed, reason, published, scores)
        VALUES (${run.featuredSlug}, ${run.leaderSlug}, ${run.changed}, ${run.reason},
                ${run.published}, ${JSON.stringify(run.scores)}::jsonb)
      `;
      await sql`
        DELETE FROM discovery_runs
        WHERE ran_at < now() - make_interval(days => ${RUN_RETENTION_DAYS})
      `;
    },

    /** When scores were last handed to the public site, or `null` if never. */
    async lastPublishedAt(): Promise<Date | null> {
      const rows = await sql`
        SELECT max(ran_at) AS at FROM discovery_runs WHERE published
      `;
      return toDate(rows[0]?.at);
    },

    /** slug → score from the latest PUBLISHED run; empty before the first. */
    async publishedScores(): Promise<Record<string, number>> {
      const rows = await sql`
        SELECT e->>'slug' AS slug, (e->>'score')::float8 AS score
        FROM (
          SELECT scores FROM discovery_runs WHERE published ORDER BY ran_at DESC LIMIT 1
        ) latest, jsonb_array_elements(latest.scores) AS e
      `;
      const out: Record<string, number> = {};
      for (const row of rows) {
        // `Number(null)` is 0, a real-looking score; a missing one is skipped.
        if (row.score === null || row.score === undefined) continue;
        const score = Number(row.score);
        if (row.slug && Number.isFinite(score)) out[String(row.slug)] = score;
      }
      return out;
    },

    /** The most recent runs, newest first. */
    async recentRuns(limit: number): Promise<StoredRun[]> {
      const rows = await sql`
        SELECT id, ran_at, featured_slug, leader_slug, changed, reason, published, scores
        FROM discovery_runs ORDER BY ran_at DESC LIMIT ${limit}
      `;
      return rows.map(toRun);
    },

    /** Every game's score in every run of the last `days`, oldest first. */
    async scoreHistory(days: number): Promise<ScorePoint[]> {
      const rows = await sql`
        SELECT r.ran_at, e->>'slug' AS slug, (e->>'score')::float8 AS score
        FROM discovery_runs r, jsonb_array_elements(r.scores) AS e
        WHERE r.ran_at >= now() - make_interval(days => ${days})
        ORDER BY r.ran_at ASC
      `;
      const out: ScorePoint[] = [];
      for (const row of rows) {
        const ranAt = toDate(row.ran_at);
        const score = Number(row.score);
        if (ranAt && row.slug && Number.isFinite(score)) out.push({ ranAt, slug: String(row.slug), score });
      }
      return out;
    },
  };
}

export type DiscoveryStore = ReturnType<typeof createDiscoveryStore>;
