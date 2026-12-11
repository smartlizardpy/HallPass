/**
 * HallPass — the discovery scores as the PUBLIC pages read them.
 *
 * `server-only`. The homepage hands these to the browser, where "for you"
 * uses them as its popularity prior (`for-you.ts`).
 *
 * ── WHY ONLY PUBLISHED RUNS ────────────────────────────────────────────────
 * The homepage is prerendered (ISR), and it regenerates whenever data it read
 * is expired. The engine runs every hour; if every run expired these scores,
 * the homepage would be rebuilt and rewritten 24 times a day for numbers that
 * only nudge an ordering. So `engine.ts` PUBLISHES a run only when the
 * featured game changes or the last published run is
 * `PUBLISH_INTERVAL_MS` (`engine.ts`) old, and only a published run reaches here. See
 * `cache-lifetimes.ts` for what a regeneration costs.
 *
 * The read is memoised under {@link DISCOVERY_SIGNALS_TAG}, which the engine
 * expires when it publishes; the day-long lifetime is only a backstop. It
 * resolves to `{}` on any failure, and every consumer treats an empty map as
 * "no signal" and falls back to the play counts it used before.
 */

import "server-only";
import { unstable_cache } from "next/cache";
import { PUBLIC_PLAY_COUNTS_TTL_SECONDS } from "@/app/lib/cache-lifetimes";
import { discoveryStore } from "./index";

export const DISCOVERY_SIGNALS_TAG = "discovery-signals";

/**
 * Throws on failure on purpose, inside the cache: `unstable_cache` stores only
 * a fulfilled result, so a database blip must not cache `{}` for a day.
 */
const readPublished = unstable_cache(
  () => discoveryStore.publishedScores(),
  ["discovery-published-scores"],
  { revalidate: PUBLIC_PLAY_COUNTS_TTL_SECONDS, tags: [DISCOVERY_SIGNALS_TAG] },
);

/** slug → trending score in [0, 1], or `{}` when there is none. Never throws. */
export async function getTrendingScores(): Promise<Record<string, number>> {
  try {
    return await readPublished();
  } catch {
    return {};
  }
}
