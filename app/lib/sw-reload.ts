/**
 * When the page may reload itself, and how often.
 *
 * WHY THIS EXISTS — INCIDENT 2026-12-12 (see `INCIDENT_2026-12-12.md`). One
 * iPad reloaded `/game/conquest` 700 times in 20 minutes and reinstalled the
 * service worker 862 times, ~445k requests and ~10 GB. The amplifier was the
 * page's `controllerchange` handler: it reloaded on EVERY controller change,
 * including the very first one (a fresh install claiming a page that had no
 * worker), with no cooldown across documents. The worker always `skipWaiting`s
 * and `clients.claim()`s, so on a device whose registration did not survive a
 * reload, every load was a first install, every install claimed the page, and
 * every claim reloaded it.
 *
 * THE RULES, each closing one leg of that loop:
 *
 *   1. A FIRST INSTALL NEVER RELOADS. If no worker controlled the page when it
 *      loaded, the page is already running the current deploy's code — the
 *      worker that just claimed it has nothing newer to offer. Reloading only
 *      makes sense when an OLD worker is being replaced.
 *   2. ONE SELF-RELOAD PER COOLDOWN, PERSISTED. The cooldown is stored, so it
 *      holds across the documents a reload creates — module state (the old
 *      `reloaded` flag) resets with every new document and protects nothing.
 *      Both reload reasons (a new worker, a stale build) share ONE slot: a
 *      deploy usually triggers both, and one reload cures both.
 *   3. NO STORAGE, NO RELOAD. If the slot cannot be read AND written, the page
 *      cannot prove it is not looping, so it does not reload. A stale page that
 *      fails to refresh itself is a nuisance; a page that cannot remember it
 *      just reloaded is an unbounded request loop.
 */

/** The single stored slot both reload paths in `PWA.tsx` share. */
export const SELF_RELOAD_KEY = "hp:stale-reload-at";

/** At most one self-initiated reload per this window. */
export const SELF_RELOAD_COOLDOWN_MS = 10 * 60_000;

/**
 * May a `controllerchange` reload the page? Rule 1 only; the cooldown is
 * {@link claimSelfReload}'s job.
 */
export function shouldReloadOnControllerChange(
  hadControllerAtLoad: boolean,
): boolean {
  return hadControllerAtLoad;
}

/** The slice of `Storage` the cooldown needs. */
export type ReloadSlotStore = Pick<Storage, "getItem" | "setItem">;

/**
 * Take the self-reload slot if the cooldown allows: `true` means "reload now"
 * (and the slot is already stamped), `false` means "do not reload".
 *
 * Tries each store in order — `localStorage` survives tab closes, while
 * `sessionStorage` is the fallback where `localStorage` is blocked. A store
 * counts only if the stamp READS BACK after writing it: a store that accepts
 * writes and forgets them (a full or ephemeral one) would otherwise pass the
 * check every time and permit a reload per document — the loop again. With no
 * working store the answer is `false` (rule 3).
 */
export function claimSelfReload(
  stores: ReadonlyArray<ReloadSlotStore | null | undefined>,
  now: number,
  cooldownMs: number = SELF_RELOAD_COOLDOWN_MS,
): boolean {
  for (const store of stores) {
    if (!store) continue;
    try {
      const last = Number(store.getItem(SELF_RELOAD_KEY) ?? 0);
      if (Number.isFinite(last) && now - last < cooldownMs && now >= last) {
        return false;
      }
      const stamp = String(now);
      store.setItem(SELF_RELOAD_KEY, stamp);
      if (store.getItem(SELF_RELOAD_KEY) !== stamp) continue;
      return true;
    } catch {
      // Blocked, full or absent: try the next store.
    }
  }
  return false;
}
