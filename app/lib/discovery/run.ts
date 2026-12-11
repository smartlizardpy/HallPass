/**
 * HallPass — the featured-game engine bound to the real catalogue, PostHog,
 * Neon and Next's cache. The route and the dashboard's actions both run it
 * through here, so they cannot differ in what a run writes or expires.
 */

import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAG, resolveGames, setFeaturedGame } from "@/app/lib/games-store";
import { getGamePlayCounts } from "@/app/lib/stats";
import { runDiscovery, type RunReport } from "./engine";
import { discoveryStore } from "./index";
import { getDiscoveryMetrics } from "./metrics";
import { DISCOVERY_SIGNALS_TAG } from "./signals";

export function runDiscoveryLive({ dryRun = false } = {}): Promise<RunReport> {
  return runDiscovery(
    {
      games: resolveGames,
      metrics: getDiscoveryMetrics,
      lifetimePlays: getGamePlayCounts,
      store: discoveryStore,
      feature: setFeaturedGame,
      revalidate: ({ featured, published }) => {
        if (featured) {
          // The same surfaces the curation page expires for a featured change,
          // in the Route Handler form (`{ expire: 0 }`: expire now, not stale).
          revalidateTag(CACHE_TAG, { expire: 0 });
          revalidatePath("/");
          if (featured.from) revalidatePath(`/game/${featured.from}`);
          revalidatePath(`/game/${featured.to}`);
        }
        if (published) revalidateTag(DISCOVERY_SIGNALS_TAG, { expire: 0 });
      },
      now: () => new Date(),
    },
    { dryRun },
  );
}
