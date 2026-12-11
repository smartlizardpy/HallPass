/**
 * HallPass — where a play came from, for the `entry_source` property on
 * `game_started`.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The featured game is chosen from play data (`app/lib/discovery/`). Featuring a
 * game earns it plays, and if those plays counted toward its own score it would
 * keep itself featured for ever. So the plays the BANNER produced have to be
 * told apart from the ones the player found on their own, and only the second
 * kind is scored.
 *
 * ── WHY A HAND-OFF, NOT A PROP ──────────────────────────────────────────────
 * The banner does not start a play. It opens the game's store page, and the
 * play starts later in `PlayerOverlay`, on a different page, after a navigation.
 * So the banner leaves a note in `sessionStorage` naming the slug, and the
 * overlay takes it when that same slug starts. The note is consumed once,
 * matches only its own slug and goes stale after {@link MAX_AGE_MS}, so a
 * banner click that never became a play cannot attribute a later, unrelated
 * play of that game to the banner.
 *
 * ── TWO VALUES, ON PURPOSE ──────────────────────────────────────────────────
 * `featured` and `organic`. Every other surface is "organic" because nothing
 * reads a finer split yet, and recording one would mean marking every card,
 * row and search result on the site. Adding a value later is additive: older
 * events simply have no `entry_source`, which the discovery query already
 * treats as organic.
 *
 * Board-mode plays from the banner (which skip the store page and open the game
 * straight away) are marked the same way, by the same click handler.
 *
 * Browser-only and fail-soft: with storage blocked (private mode, a locked-down
 * school profile) every play reads as organic, which is the old behaviour.
 */

export type PlaySource = "featured" | "organic";

/** Long enough to read a store page and press Play; short enough not to linger. */
export const MAX_AGE_MS = 30 * 60_000;

const KEY = "hp:play-source";

type Note = { slug: string; source: PlaySource; at: number };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Record that the next play of `slug` comes from `source`. */
export function markPlaySource(slug: string, source: PlaySource, now = Date.now()): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(KEY, JSON.stringify({ slug, source, at: now } satisfies Note));
  } catch {
    // Quota or a blocked write: the play is simply counted as organic.
  }
}

/**
 * The source of a play of `slug` that is starting now, consuming the note.
 *
 * A note for a DIFFERENT slug is left in place: the player may have opened
 * another game from the store page's related row before going back.
 */
export function takePlaySource(slug: string, now = Date.now()): PlaySource {
  const store = storage();
  if (!store) return "organic";
  try {
    const raw = store.getItem(KEY);
    if (!raw) return "organic";
    const note = JSON.parse(raw) as Partial<Note>;
    if (note.slug !== slug) return "organic";
    store.removeItem(KEY);
    const fresh = typeof note.at === "number" && now - note.at >= 0 && now - note.at <= MAX_AGE_MS;
    return fresh && note.source === "featured" ? "featured" : "organic";
  } catch {
    return "organic";
  }
}
