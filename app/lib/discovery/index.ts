/**
 * HallPass — the featured-game engine's store bound to the shared Neon client.
 * Mirrors `app/lib/play-totals/index.ts`; the factory stays testable, this is
 * the module that reaches for the real connection.
 */

import "server-only";
import { sql } from "@/app/lib/db";
import { createDiscoveryStore } from "./store";

export const discoveryStore = createDiscoveryStore(sql);
