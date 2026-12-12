// Which prerendered routes the service worker may precache at install.
//
// Extracted from `scripts/build-sw-manifest.mjs` so the rule can be tested
// (`app/lib/precache-routes.test.ts`) — a plain-Node module, like
// `precache-budget.mjs` beside it, because an .mjs script cannot import the TS
// app. Every exclusion keeps the docblock that explains it.

/**
 * May this prerendered route be listed in the install-time precache?
 *
 * @param {string} route a key of `.next/prerender-manifest.json`'s `routes`
 * @returns {boolean}
 */
export function isPrecacheableRoute(route) {
  return !(
    route.startsWith("/_") ||
    route.startsWith("/admin") ||
    route.startsWith("/dashboard") ||
    route.startsWith("/api/") ||
    // NOTHING UNDER `/play/` IS EVER PRECACHED.
    //
    // These are the player's own pages. The ones that render their data are
    // dynamic, so they never reach the prerender manifest and cannot arrive
    // here — but `/play/account` and `/play/friends` became STATIC the moment
    // they were reduced to bare `redirect()`s into `/play/you`, and a static
    // route DOES land in the manifest. Precaching a redirect is worse than
    // useless: `sw.js` fetches every precache URL with
    // `credentials: "same-origin"` and follows redirects, so install would
    // fetch `/play/account`, follow the 307, and receive the signed-in
    // player's `/play/you` HTML — their email — as the response body.
    //
    // `isCacheable()` refuses it today because `res.redirected` is true, so
    // nothing is stored. That is a real guard but the WRONG one to depend on:
    // it exists to stop redirect-poisoning of iframe sources, and someone
    // relaxing it for that reason would silently turn a shared browser
    // profile's cache into an email leak. Excluding the prefix here means the
    // fetch never happens, which also saves every visitor a wasted install-
    // time request. See `isPrivatePath` in `public/sw.js` for the runtime half.
    route === "/play" ||
    route.startsWith("/play/") ||
    // NO CHALLENGE LINK IS EVER PRECACHED. `/c/<code>` is dynamic (it reads a
    // per-code row), so it cannot reach the prerender manifest and cannot
    // arrive here today — this is the same belt-and-braces the `/play/`
    // exclusion above is written under, and for the same reason: the day one
    // of these becomes static, precaching it would pin ONE person's challenge
    // card into a cache shared by everybody on the browser profile, and serve
    // it under a URL that belongs to somebody else's code.
    route.startsWith("/c/") ||
    // NOR ANY GAME INVITE, for the same reason: `/i/<code>` is one person's
    // invite under a URL that belongs to its code. Dynamic today, excluded
    // anyway.
    route.startsWith("/i/") ||
    // NO GENERATED SOCIAL CARD IS EVER PRECACHED. `/opengraph-image` and the
    // per-category/per-tag ones under it are statically optimised, so they DO
    // reach the prerender manifest — verified, not assumed: the home card
    // appeared here the first build after it was added. Each is a 1200x630
    // PNG that only a crawler ever fetches, and precaching them would spend a
    // visitor's install budget (and their data) on images no visitor sees.
    /\/(?:opengraph|twitter)-image(?:-[a-z0-9]+)?$/.test(route) ||
    route === "/favicon.ico" ||
    // NO COLLECTIBLE CARD PAGE IS PRECACHED. They are static (one per catalogue
    // card), so every one of them reached this list without anyone deciding it
    // should: 127 pages, about a quarter of every install. INCIDENT_2026-12-12
    // is what that costs when installs repeat — one looping iPad fetched
    // `/collectibles/<id>` 109,459 times in 20 minutes. A card page is a share
    // target, not somewhere a player goes offline, and one that IS visited is
    // still kept by the worker's runtime `networkFirst` cache.
    route.startsWith("/collectibles/")
  );
}

/**
 * The most URLs one install may fetch. Every listed URL is downloaded by every
 * device on every deploy (and on every reinstall — see INCIDENT_2026-12-12), so
 * the list must not grow just because content did. At the time of writing the
 * list is ~300 URLs; the cap leaves room for ~35 more games.
 *
 * Over the cap the BUILD FAILS rather than quietly shipping a bigger install:
 * production stays on the last good deploy while someone decides what to leave
 * out (an exclusion above, or `scripts/lib/precache-budget.mjs` for game files).
 */
export const MAX_PRECACHE_URLS = 450;

/**
 * Why a precache list is too big to ship, or `null` when it is fine.
 *
 * @param {string[]} urls the final precache list
 * @param {number} [max]
 * @returns {string | null}
 */
export function precacheSizeError(urls, max = MAX_PRECACHE_URLS) {
  if (urls.length <= max) return null;
  const byArea = new Map();
  for (const url of urls) {
    const area = url.split("/")[1] || "/";
    byArea.set(area, (byArea.get(area) ?? 0) + 1);
  }
  const top = [...byArea.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([area, n]) => `/${area}: ${n}`)
    .join(", ");
  return `${urls.length} URLs is over the precache cap of ${max} (${top}). Exclude something in scripts/lib/precache-routes.mjs or raise MAX_PRECACHE_URLS deliberately.`;
}
