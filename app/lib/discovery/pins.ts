/**
 * HallPass — how long a game picked by hand stays featured.
 *
 * Pure and client-safe: the curation picker renders these options and the
 * server action parses what it posts, from the same list, so the two cannot
 * drift. While a pin is in force the engine leaves the featured game alone
 * (`select.ts`); when it ends, the engine takes the game over and its normal
 * rules apply.
 *
 * A DEFAULT THAT ENDS. Every pick on the curation page is a pin, so a pin with
 * no end as the default would quietly switch the engine off the first time
 * anyone featured a game by hand. A day is long enough for a launch or an
 * event; "until unpinned" is there for when that is really meant.
 */

export type PinChoice = "24h" | "7d" | "forever";

export const PIN_OPTIONS: readonly { value: PinChoice; label: string; ms: number | null }[] = [
  { value: "24h", label: "24 hours", ms: 24 * 60 * 60_000 },
  { value: "7d", label: "7 days", ms: 7 * 24 * 60 * 60_000 },
  { value: "forever", label: "Until I unpin it", ms: null },
];

export const DEFAULT_PIN: PinChoice = "24h";

/**
 * When a pin chosen at `now` ends: a Date, `null` for no end, or `undefined`
 * for a value that is not one of {@link PIN_OPTIONS} (a forged or stale form).
 */
export function pinEnd(value: unknown, now: Date): Date | null | undefined {
  const option = PIN_OPTIONS.find((o) => o.value === value);
  if (!option) return undefined;
  return option.ms === null ? null : new Date(now.getTime() + option.ms);
}
