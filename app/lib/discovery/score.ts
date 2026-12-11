/**
 * HallPass — the discovery score: how strongly the arcade's own players are
 * pulling towards each game right now.
 *
 * PURE and DOM-free, like `for-you.ts`, so every rule here is unit-tested with
 * made-up numbers. `metrics.ts` measures, `select.ts` decides what to feature,
 * `engine.ts` wires them together; this module only scores.
 *
 * ── THE SIGNALS ─────────────────────────────────────────────────────────────
 * All of them count ORGANIC plays only — `game_started` without
 * `entry_source = "featured"` (see `app/lib/play-source.ts`). The featured
 * banner's own plays are left out, or the featured game would score itself into
 * staying featured.
 *
 *   popularity   plays in the last 7 days
 *   devices      distinct devices that played it in the last 7 days
 *   growth       the last 72 hours against the SAME 72 hours a week earlier
 *   returning    the share of those devices that came back on another day
 *   discovery    new, or little played so far — a small lift for the unseen
 *
 * There is no engagement signal: nothing the site records says how long a game
 * was played for. The 5% it would have carried went to popularity.
 *
 * ── WHY EACH IS SCALED THE WAY IT IS ────────────────────────────────────────
 * Counts (popularity, devices) are LOG-scaled against the busiest game. Play
 * counts are heavy-tailed: with a straight ratio, a 48-play game puts a 9-play
 * game at 0.19 and every quiet game at zero, so the signal only ever says
 * "the leader leads". On a log scale the 9-play game reads 0.59 and the
 * difference between 2 plays and 9 still registers.
 *
 * Growth is SMOOTHED, then read on an absolute scale rather than against the
 * other games. `(recent + K) / (prior + K)` with K = {@link GROWTH_PRIOR} pulls
 * small numbers towards "no change": 2 → 9 plays is +350% raw but 1.58x here,
 * against 1.53x for 28 → 48. Then log2 maps half-as-much to 0, flat to 0.5 and
 * double to 1. The window is the same three days of the week a week earlier —
 * the baseline `alerts/` uses, and for the same reason: a site played at school
 * is quiet every weekend, and "this week against last week" compares Monday
 * with Monday.
 *
 * Returning is a RATE, shrunk towards zero by {@link RETURNING_PRIOR} extra
 * devices so three devices of which two came back does not beat forty of which
 * twenty did. A rate rather than a count because a count would only repeat the
 * devices signal.
 *
 * ── ELIGIBLE TO BE FEATURED ─────────────────────────────────────────────────
 * Every game is SCORED (the score also feeds "for you"), but only some may be
 * featured:
 *   * at least {@link MIN_DEVICES} distinct devices — below that the numbers are
 *     a handful of people, and one class can crown a game;
 *   * playable on a desktop. The banner is only drawn by the desktop catalogue
 *     (the phone shell has none), so a phone-only game would be featured to the
 *     one audience that cannot play it. An untagged game is allowed, as it is
 *     everywhere else (`playsOn` treats unknown as not unplayable).
 * Staged games never reach this module: the caller scores `resolveGames()`, the
 * public catalogue.
 */

import type { Game } from "../games";

/** One game's organic play data, as `metrics.ts` measures it. */
export type GameMetrics = {
  slug: string;
  /** Organic plays in the last 7 days. */
  plays7d: number;
  /** Distinct devices with an organic play in the last 7 days. */
  devices7d: number;
  /** Organic plays in the last 72 hours. */
  recent72h: number;
  /** Organic plays in the same 72 hours one week earlier. */
  prior72h: number;
  /** Of `devices7d`, how many played it on two or more separate days. */
  returning7d: number;
};

export type ScoreWeights = {
  popularity: number;
  devices: number;
  growth: number;
  returning: number;
  discovery: number;
};

/** The starting weights. They sum to 1, so a score is in [0, 1]. */
export const DEFAULT_WEIGHTS: ScoreWeights = {
  popularity: 0.35,
  devices: 0.25,
  growth: 0.2,
  returning: 0.15,
  discovery: 0.05,
};

/** Fewest distinct devices a game needs before it may be featured. */
export const MIN_DEVICES = 5;
/** Plays added to both sides of the growth ratio. */
export const GROWTH_PRIOR = 10;
/** Devices added to the denominator of the returning rate. */
export const RETURNING_PRIOR = 5;

export type Ineligible = "too-few-devices" | "not-on-desktop";

/** One game's score, with the parts that made it — the dashboard shows all of it. */
export type GameScore = {
  slug: string;
  /** Weighted sum of `parts`, in [0, 1]. */
  score: number;
  /** Each signal on its own 0–1 scale, before weighting. */
  parts: ScoreWeights;
  metrics: GameMetrics;
  eligible: boolean;
  reason: Ineligible | null;
};

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** `x` against `max` on a log scale; 0 when nothing has been played at all. */
export function logScale(x: number, max: number): number {
  if (max <= 0) return 0;
  return clamp01(Math.log1p(Math.max(0, x)) / Math.log1p(max));
}

/** Smoothed growth on an absolute scale: 0.5x → 0, flat → 0.5, 2x → 1. */
export function growthScore(recent: number, prior: number, k = GROWTH_PRIOR): number {
  const ratio = (Math.max(0, recent) + k) / (Math.max(0, prior) + k);
  return clamp01((Math.log2(ratio) + 1) / 2);
}

/** The shrunk share of devices that came back on another day. */
export function returningRate(returning: number, devices: number): number {
  return clamp01(Math.max(0, returning) / (Math.max(0, devices) + RETURNING_PRIOR));
}

const EMPTY = (slug: string): GameMetrics => ({
  slug,
  plays7d: 0,
  devices7d: 0,
  recent72h: 0,
  prior72h: 0,
  returning7d: 0,
});

/**
 * Score every game in `games`, best first.
 *
 * A game with no metrics row (nobody played it in the window) is scored on
 * zeros rather than dropped, so the dashboard can show it and "for you" gets a
 * value for every game. `lifetimePlays` is the public play count, used only by
 * the discovery signal.
 */
export function scoreGames(
  games: readonly Game[],
  metrics: readonly GameMetrics[],
  lifetimePlays: Readonly<Record<string, number>>,
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): GameScore[] {
  const bySlug = new Map(metrics.map((m) => [m.slug, m] as const));
  const rows = games.map((g) => bySlug.get(g.slug) ?? EMPTY(g.slug));

  const maxPlays = Math.max(0, ...rows.map((m) => m.plays7d));
  const maxDevices = Math.max(0, ...rows.map((m) => m.devices7d));
  const rates = rows.map((m) => returningRate(m.returning7d, m.devices7d));
  const maxRate = Math.max(0, ...rates);
  const maxLifetime = Math.max(0, ...games.map((g) => lifetimePlays[g.slug] ?? 0));

  const scored = games.map((game, i): GameScore => {
    const m = rows[i];
    const parts: ScoreWeights = {
      popularity: logScale(m.plays7d, maxPlays),
      devices: logScale(m.devices7d, maxDevices),
      growth: m.recent72h + m.prior72h > 0 ? growthScore(m.recent72h, m.prior72h) : 0,
      returning: maxRate > 0 ? rates[i] / maxRate : 0,
      // Half for being marked new, half for having been little played so far.
      discovery:
        0.5 * Number(Boolean(game.isNew)) +
        0.5 * (1 - logScale(lifetimePlays[game.slug] ?? 0, maxLifetime)),
    };
    const score =
      weights.popularity * parts.popularity +
      weights.devices * parts.devices +
      weights.growth * parts.growth +
      weights.returning * parts.returning +
      weights.discovery * parts.discovery;

    const reason: Ineligible | null =
      game.platform === "mobile"
        ? "not-on-desktop"
        : m.devices7d < MIN_DEVICES
          ? "too-few-devices"
          : null;

    return { slug: game.slug, score: clamp01(score), parts, metrics: m, eligible: reason === null, reason };
  });

  // Best first; the catalogue's own order breaks ties so a run is reproducible.
  return scored
    .map((s, index) => ({ s, index }))
    .sort((a, b) => b.s.score - a.s.score || a.index - b.index)
    .map(({ s }) => s);
}
