/**
 * HallPass — choosing THE featured game from the discovery scores.
 *
 * PURE, like `score.ts`. Given the scores, what is featured now and since when,
 * it says which game should be featured and why. It writes nothing; `engine.ts`
 * applies the answer.
 *
 * ── THE BRAKES ─────────────────────────────────────────────────────────────
 * The top score is not simply crowned on every run. Scores wobble from hour to
 * hour, and a banner that changes whenever two games trade places tells a
 * returning player nothing and spends a homepage regeneration each time. So,
 * in the order they are checked:
 *
 *   1. A PIN wins. An admin who picks a game by hand gets that game until the
 *      pin runs out (or for good, with no end) — the override the dashboard
 *      promises.
 *   2. NO EVIDENCE, NO CHANGE. With no eligible game at all, the current one
 *      stays. A quiet weekend is not a reason to feature a random game.
 *   3. AN EMPTY OR UNFEATURABLE SLOT IS FILLED. If nothing is featured, or the
 *      featured game has left the public catalogue or cannot be played on a
 *      desktop, the best eligible game takes it straight away.
 *   4. A MINIMUM TENURE. A game the engine featured keeps the slot for at least
 *      {@link MIN_TENURE_MS}.
 *   5. A MARGIN. After that, a challenger must score {@link SWITCH_MARGIN} more
 *      than the current game (relative) to replace it. The current game is
 *      judged on its own score even if it has dropped below the device
 *      threshold: falling out of eligibility is not, by itself, a reason to
 *      switch to a game that is barely better.
 *
 * The feedback loop the banner could create is handled upstream: the scores
 * count organic plays only (`play-source.ts`). These brakes are about
 * stability, not about that loop.
 */

import type { GameScore } from "./score";

export const MIN_TENURE_MS = 12 * 60 * 60_000;
/** A challenger needs a score at least this much higher (0.2 = 20%). */
export const SWITCH_MARGIN = 0.2;

/** Who put the current game there, and the terms. */
export type FeaturedState = {
  slug: string;
  source: "engine" | "manual";
  /** When this game became featured. */
  since: Date;
  /**
   * For a manual pick: when the pin ends, or `null` for a pin with no end.
   * Ignored for an engine pick.
   */
  pinnedUntil: Date | null;
  /** The dashboard user who pinned it, for the dashboard; not used to decide. */
  setBy?: string | null;
};

export type SelectionReason =
  | "pinned"
  | "no-eligible-game"
  | "filled-empty-slot"
  | "current-unfeaturable"
  | "already-leading"
  | "min-tenure"
  | "below-margin"
  | "challenger-won";

export type Selection = {
  /** The game that should be featured after this run. */
  slug: string | null;
  /** True when `slug` differs from what was featured before. */
  changed: boolean;
  reason: SelectionReason;
  /** The best eligible game, whether or not it won. */
  leader: string | null;
};

/** Is a manual pin still in force at `now`? */
export function pinActive(state: FeaturedState | null, now: Date): boolean {
  if (!state || state.source !== "manual") return false;
  return state.pinnedUntil === null || state.pinnedUntil.getTime() > now.getTime();
}

/**
 * The selection.
 *
 * `current` is the slug the public catalogue features right now; `state` is
 * the engine's record of it, which may be missing (first run) or describe a
 * different game (someone changed the flag without going through here). A
 * state that does not match `current` is ignored, and the current game is
 * treated as having been featured for long enough.
 *
 * `scores` must be sorted best first, as `scoreGames` returns them.
 */
export function selectFeatured({
  scores,
  current,
  state,
  now,
}: {
  scores: readonly GameScore[];
  current: string | null;
  state: FeaturedState | null;
  now: Date;
}): Selection {
  const leaderScore = scores.find((s) => s.eligible) ?? null;
  const leader = leaderScore?.slug ?? null;
  const keep = (reason: SelectionReason): Selection => ({ slug: current, changed: false, reason, leader });
  const take = (reason: SelectionReason): Selection => ({
    slug: leader,
    changed: leader !== current,
    reason,
    leader,
  });

  const matching = state && state.slug === current ? state : null;
  if (pinActive(matching, now)) return keep("pinned");
  if (!leaderScore) return keep("no-eligible-game");
  if (current === null) return take("filled-empty-slot");

  const currentScore = scores.find((s) => s.slug === current);
  // Not scored = not in the public catalogue any more (removed, or staged).
  if (!currentScore || currentScore.reason === "not-on-desktop") return take("current-unfeaturable");
  if (leader === current) return keep("already-leading");

  const since = matching?.since.getTime() ?? Number.NEGATIVE_INFINITY;
  if (now.getTime() - since < MIN_TENURE_MS) return keep("min-tenure");

  return leaderScore.score >= currentScore.score * (1 + SWITCH_MARGIN)
    ? take("challenger-won")
    : keep("below-margin");
}
