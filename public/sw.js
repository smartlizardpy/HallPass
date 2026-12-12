// HALLPASS service worker — offline-first PWA.
// Generated manifest provides BUILD_ID + URL list.
self.importScripts("/sw-manifest.js");

const BUILD_ID = self.__SW_BUILD_ID || "dev";
const PRECACHE_URLS = self.__SW_PRECACHE || [];
// The same list as request pathnames, so a lookup by `url.pathname` agrees with
// the manifest about percent-encoding (a space in a bundle path, say).
const PRECACHED_PATHS = new Set(
  PRECACHE_URLS.map((u) => new URL(u, self.location.origin).pathname),
);
const STATIC_CACHE = `hp-static-${BUILD_ID}`;
// Runtime + meta caches are intentionally NOT keyed by BUILD_ID: they must
// survive deploys so the games-version sentinel + warm runtime entries persist.
const RUNTIME_CACHE = "hp-runtime";
const META_CACHE = "hp-meta";
// Absolute sentinel URL — relative strings resolve against the SW origin and
// could collide with a real route.
const GAMES_VERSION_KEY = "https://hallpass.local/__sw__/games-version";

// Paths whose responses are PER-VIEWER and must never sit in a shared cache.
// `hp-runtime` is deliberately not keyed by BUILD_ID and is shared by everyone
// using the browser profile, so a cached `/play/you` is one user's email and
// standings waiting to be served to the next. Used in two places: the fetch
// handler never reads or writes the cache for these, and `activate` purges
// anything an EARLIER version of this service worker already stored.
//
// "NEVER CACHED" IS NOT "NEVER INTERCEPTED", and the difference is this comment's
// whole job. The handler used to `return` for these paths, which left the browser
// to answer an offline navigation with its own network error page — a dead end
// reached by tapping a tab. Navigations into the player's own subtree are now
// answered with a PRECACHED, PII-free document ({@link privateOfflineDoc}) that
// says the page needs a connection. Nothing about the private response itself is
// stored, read back, or reused: see {@link privatePageFallback}.
/* @pure-start isPrivatePath */
function isPrivatePath(pathname) {
  return (
    // The ENTIRE `/play/you` subtree, matched as a prefix rather than tab by
    // tab. `/play/you` renders the player's own standings and
    // `/play/you/settings` renders their email address, so every tab that
    // exists today would qualify on its own merits — but naming them one by one
    // means the next tab someone adds leaks until somebody remembers to come
    // back here. A subtree match cannot be forgotten.
    pathname.startsWith("/play/you") ||
    // The two OLD profile URLs, which are now 307s into that subtree. This is
    // NOT about the redirect response itself — a bare 307 carries no PII. It is
    // about what the service worker actually receives: `networkFirst` calls
    // `fetch(req)` with the default `redirect: "follow"`, so the response that
    // comes back is the BODY of the private destination, and it would be stored
    // under the public key `/play/account`, where `purgePrivateEntries` — which
    // matches on the cached request's own path — could never find it again.
    // `isCacheable`'s `!res.redirected` check happens to block that today, but
    // that check exists to stop redirect-poisoning of iframe sources, not to
    // protect anyone's email; a privacy guarantee must not rest on a guard kept
    // for an unrelated reason. Listing them costs nothing: neither route renders
    // any content of its own any more.
    pathname.startsWith("/play/account") ||
    pathname.startsWith("/play/friends") ||
    pathname.startsWith("/u/") ||
    // The challenge picker. It renders the viewer's own friend list, and it is
    // loaded as an IFRAME — which still reaches the fetch handler as a navigate
    // request, so without this it would be cached into `hp-runtime` and served
    // to the next person on a shared school machine. It is dynamic (it calls
    // `auth()`) and so never enters the precache, but that is a separate
    // mechanism and not a substitute for this one.
    pathname.startsWith("/embed/") ||
    // Game invites. `/i/<code>` is dynamic and reads a per-code row, and for a
    // STAGED game it is per-viewer too (a tester sees the card, everyone else
    // "run out"), so a cached copy could show one person's answer to the next
    // on a shared machine. Never stored, like the challenge picker above.
    pathname.startsWith("/i/")
  );
}
/* @pure-end */

/* @pure-start privateOfflineDoc */
/**
 * Which precached document answers a failed NAVIGATION to a never-cached page,
 * or `null` to leave the navigation alone.
 *
 * ONLY THE PLAYER'S OWN SUBTREE gets one, and that is a scope decision rather
 * than an oversight. `/play/you` (plus the two legacy URLs that 307 into it) is
 * reached by tapping a tab that is always on screen, so its dead end is one
 * thumb away and lands on a page that can NEVER be cached — the fallback is the
 * only answer that will ever exist. The other private paths are different
 * journeys with different right answers: `/u/<name>` is somebody else's profile,
 * arrived at from a shared link, and `/embed/` is a panel inside a game where a
 * full-page offline document would be nonsense. Both keep today's behaviour
 * until someone designs for them deliberately.
 *
 * Matched as "the path itself or something under it", NOT the bare `startsWith`
 * that `isPrivatePath` uses. That looseness is harmless where it lives (a wider
 * never-cache net costs nothing), but here it decides what a URL is SHOWN, and
 * `/play/younger` must not be told it is the player's own page.
 */
function privateOfflineDoc(pathname) {
  const own = ["/play/you", "/play/account", "/play/friends"];
  for (const base of own) {
    if (pathname === base || pathname.startsWith(`${base}/`)) {
      return "/offline/you";
    }
  }
  return null;
}
/* @pure-end */

// Whether a fetched response is a real same-origin success the page can be
// handed — the first half of `isCacheable`, without the cache-control rule.
// Kept as its own block (not called from `isCacheable`) because the tests
// extract each block on its own. See `networkFirstWithStaticFallback` for why
// the two must not be conflated.
/* @pure-start isUsableResponse */
function isUsableResponse(res) {
  return Boolean(
    res &&
      res.ok &&
      !res.redirected &&
      (res.type === "basic" || res.type === "default"),
  );
}
/* @pure-end */

// A response is safe to cache.put only if it's a non-redirected,
// same-origin (basic/default) success. Avoids redirect-poisoning the cache —
// some browsers refuse to serve redirected responses for iframe src.
//
// It also refuses anything the server marked `no-store` or `private`. Those
// directives are the origin saying "this body is for one viewer, don't keep a
// copy": a staged game's files, or a tester's view of a gated route. Every
// `cache.put` of a fetched response in this file goes through here (install
// precache, the runtime strategies, the games refresh), so this is the one place
// that keeps such a response out of every device cache. Public responses carry
// neither directive, so they behave exactly as before.
/* @pure-start isCacheable */
function isCacheable(res) {
  if (
    !(
      res &&
      res.ok &&
      !res.redirected &&
      (res.type === "basic" || res.type === "default")
    )
  ) {
    return false;
  }
  const cc = (res.headers && res.headers.get("cache-control")) || "";
  return !/(^|[\s,])(no-store|private)(?=$|[\s,=])/i.test(cc);
}
/* @pure-end */

/* @pure-start precacheRequestInit */
/**
 * How install fetches one precache URL, or `null` to leave it to `activate`.
 *
 * EVERY INSTALL IS PAID FOR BY EVERY DEVICE, and INCIDENT_2026-12-12 showed it
 * can be paid hundreds of times by one: a looping iPad re-ran this install 862
 * times in 20 minutes. So each rule here removes a request that bought nothing:
 *
 *   - `/game-html/<slug>/` IS SKIPPED. `activate` runs `refreshAllGameHtml()`,
 *     which fetches every one of these anyway, caches a 200 (a Blob override)
 *     into `hp-runtime`, and drops a stale entry on a 307. Install fetched them
 *     first, so each was downloaded twice per install — and today every one is
 *     a 307 that `isCacheable` refuses, so install's copy was never kept at all.
 *     The iframe strategy finds the refreshed entry via `caches.match`, which
 *     searches every cache.
 *   - `/_next/static/*` USES THE HTTP CACHE. Those files are content-hashed and
 *     served `immutable`; a file with the same name IS the same bytes, so
 *     `cache: "reload"` only re-downloaded what the browser already held.
 *     Everything else (documents, game files, icons) keeps `reload`, which is
 *     what makes a precached document's `date` this install's — `pickFresher`
 *     depends on that, and only ever compares documents.
 *   - `x-hp-sw: precache` MARKS THE REQUEST as the worker's own, so firewall
 *     rules and logs can tell install traffic from a person browsing.
 */
function precacheRequestInit(url) {
  if (url.startsWith("/game-html/")) return null;
  return {
    cache: url.startsWith("/_next/static/") ? "default" : "reload",
    credentials: "same-origin",
    redirect: "follow",
    headers: { "x-hp-sw": "precache" },
  };
}
/* @pure-end */

/* @pure-start forEachLimited */
/**
 * Run `task` over `items` with at most `limit` in flight, and settle when all
 * have. A task's rejection is swallowed — precaching is best-effort, one URL
 * failing must not fail the rest. Install used to start every fetch at once
 * (several hundred), which is the burst a device sends the CDN on each install.
 */
async function forEachLimited(items, limit, task) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await task(item);
      } catch {
        /* best-effort */
      }
    }
  };
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, worker));
}
/* @pure-end */

const PRECACHE_CONCURRENCY = 8;

/* @pure-start installPlan */
/**
 * Whether this install downloads the whole precache or only the app shell,
 * given when earlier installs on this device ran.
 *
 * A device that keeps reinstalling is in a loop, not keeping up with deploys —
 * a deploy is one install, and two deploys inside ten minutes is rare. From the
 * third install in the window on, only the shell is fetched: enough for the
 * site to boot and show its offline pages, not ~300 documents and game files
 * every couple of seconds. The full precache returns on the first install
 * after the window passes.
 *
 * THIS IS THE SECOND LINE OF DEFENCE, NOT THE FIRST. The history lives in
 * `hp-meta`, so it only helps where Cache Storage persists. On the device in
 * INCIDENT_2026-12-12 the registration itself did not, and Cache Storage
 * probably did not either; what stops THAT loop is the page no longer reloading
 * when a first install claims it (`app/lib/sw-reload.ts`). This bounds the
 * cost of any OTHER way a device might come to reinstall over and over.
 */
const INSTALL_LOOP_WINDOW_MS = 10 * 60_000;
const INSTALL_LOOP_LIMIT = 3;
const INSTALL_HISTORY_KEEP = 20;

function installPlan(history, now) {
  const recent = (Array.isArray(history) ? history : []).filter(
    (t) => Number.isFinite(t) && t <= now && now - t < INSTALL_LOOP_WINDOW_MS,
  );
  return {
    mode: recent.length + 1 >= INSTALL_LOOP_LIMIT ? "shell" : "full",
    history: [...recent, now].slice(-INSTALL_HISTORY_KEEP),
  };
}

/** The URLs a "shell" install still fetches: the site's own boot + offline pages. */
function isShellUrl(url) {
  return (
    url.startsWith("/_next/static/") ||
    url === "/" ||
    url === "/offline" ||
    url === "/offline/you" ||
    url === "/offline-wifi.png" ||
    url === "/manifest.webmanifest" ||
    /^\/icon-[a-z0-9-]+\.png$/.test(url)
  );
}
/* @pure-end */

const INSTALL_HISTORY_KEY = "https://hallpass.local/__sw__/install-history";

// Set by a shell-only install so the `activate` that follows skips its game
// refresh too. Worker-global, so it is lost if the browser stops the worker
// between the two events — then the refresh simply runs, as it always did.
let shellInstall = false;

// Records this install and says how much of the precache it should fetch.
// Any storage failure means "full": the history is an optimisation against
// loops, and must never be what stops a healthy device from going offline-ready.
async function planThisInstall() {
  try {
    const meta = await caches.open(META_CACHE);
    const saved = await meta.match(INSTALL_HISTORY_KEY);
    const history = saved ? JSON.parse(await saved.text()) : [];
    const plan = installPlan(history, Date.now());
    await meta.put(
      INSTALL_HISTORY_KEY,
      new Response(JSON.stringify(plan.history), {
        headers: { "content-type": "application/json" },
      }),
    );
    return plan.mode;
  } catch {
    return "full";
  }
}

// ---------- install: precache everything we can. ----------
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const mode = await planThisInstall();
      shellInstall = mode === "shell";
      const urls =
        mode === "shell" ? PRECACHE_URLS.filter(isShellUrl) : PRECACHE_URLS;
      await forEachLimited(urls, PRECACHE_CONCURRENCY, async (url) => {
        const init = precacheRequestInit(url);
        if (!init) return;
        const res = await fetch(url, init);
        if (isCacheable(res)) await cache.put(url, res.clone());
      });
      await self.skipWaiting();
    })(),
  );
});

// ---------- activate: drop old caches, claim clients. ----------
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Only sweep stale per-deploy static caches. Leave hp-runtime + hp-meta.
      await Promise.all(
        keys
          .filter((k) => k.startsWith("hp-static-") && k !== STATIC_CACHE)
          .map((k) => caches.delete(k)),
      );
      await purgePrivateEntries();
      await self.clients.claim();
    })(),
  );
  // Fire-and-forget: don't block activation on N upstream fetches. Skipped
  // after a shell-only install — that device is reinstalling in a loop, and
  // this is one more fetch per game per lap (see `installPlan`).
  if (!shellInstall) {
    event.waitUntil(
      refreshAllGameHtml().catch(() => {}),
    );
  }
});

/**
 * Evict per-viewer responses an earlier service worker already cached.
 *
 * Adding a path to the never-intercept list stops NEW leaks, but it cannot undo
 * old ones: `hp-runtime` survives deploys by design, so a device that visited
 * the account page before that path was listed still holds that user's email and
 * would still be served it on the next offline navigation. This runs
 * `isPrivatePath` over the existing keys, so each addition to that list is
 * retroactive as well as preventive — listing the `/play/you` subtree evicts
 * anything cached from it before the guard shipped.
 * Retroactive, runs once per activation, and is cheap — a cache-key enumeration
 * plus a delete for the rare match.
 */
async function purgePrivateEntries() {
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    const requests = await cache.keys();
    await Promise.all(
      requests
        .filter((req) => {
          try {
            const url = new URL(req.url);
            return (
              url.origin === self.location.origin && isPrivatePath(url.pathname)
            );
          } catch {
            return false;
          }
        })
        .map((req) => cache.delete(req)),
    );
  } catch {
    /* best-effort: never block activation on cache housekeeping */
  }
}

// ---------- fetch: same-origin only. ----------
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // PostHog/ads/etc.

  // Never intercept admin/dashboard/api — those need the network.
  //
  // PER-VIEWER PAGES ARE ALSO EXCLUDED, and that is a privacy requirement, not a
  // freshness one. `networkFirst` below writes every HTML navigation into
  // RUNTIME_CACHE, which is deliberately NOT keyed by BUILD_ID and therefore
  // survives deploys — and the cache is shared by everyone using the browser
  // profile. `/play/you/settings` renders the signed-in player's EMAIL,
  // `/play/you` their standings, and `/u/...` a specific person's profile.
  // Caching any of them means the next user of a shared school machine can be
  // served the previous user's page from the cache the moment the network
  // hiccups. Any future route that renders one specific player's data belongs in
  // this list.
  //
  // `/play/friends` USED TO BE deliberately absent, on the grounds that its
  // server shell read no session and leaked nothing. It is now in the list. The
  // page became a 307 to `/play/you/friends`, and while a redirect is not itself
  // PII, this handler never sees the bare redirect: `networkFirst` follows it and
  // gets the private page's HTML back, which without the listing would be written
  // into `hp-runtime` under the innocuous key `/play/friends` — a key
  // `purgePrivateEntries` would never recognise. Same for `/play/account`. The
  // offline value lost is a heading over an empty box, since the island it used
  // to host renders nothing without the network anyway.
  //
  // `/ingest/*` IS ANALYTICS, not one of our own routes. `next.config.ts`
  // rewrites it to PostHog, so it is same-origin and reaches this handler like
  // anything else — and because it is neither a navigation nor HTML, it fell
  // through to `cacheFirst`. That is the wrong strategy twice over. PostHog's
  // bundles (`/ingest/static/*.js`, fetched when it lazily loads its recorder
  // and exception-capture extensions) would be pinned in `hp-runtime` at
  // whatever version was seen first and served from there forever, since that
  // cache is deliberately never swept and survives deploys — the same trap
  // `/sdk/` is given `networkFirstNoHttpCache` to avoid. Nothing here belongs in
  // a shared cache anyway: it is a third party's client, its GET responses can
  // be viewer-specific, and an analytics request that fails should simply fail
  // rather than be answered from a cache a deploy ago.
  //
  // `/.well-known/*` AND `/oauth/*` ARE THE OAUTH FLOW, and neither is under
  // `/api/`, so without these two lines both fall through to `cacheFirst`. The
  // discovery documents (`/.well-known/oauth-authorization-server` and friends)
  // would then be pinned in `hp-runtime` at whatever a browser saw first and
  // served from there forever — a cache that is deliberately never swept and
  // survives deploys. Move the site to a new domain, or change an endpoint
  // path, and every returning browser keeps signing in against the old one with
  // no way to notice. `/oauth/authorize` is worse still: it is a consent screen
  // whose whole content depends on the query string and the session, and a
  // cached copy would show one app's name while approving another's request.
  //
  // `/arcade/*` IS THE OFFLINE ARCADE'S BUILD OUTPUT (hpg/src/build/arcade.ts).
  // Its `index.html` embeds the trust list for exactly the packages built in the
  // same deploy, and is not content-hashed, so `cacheFirst` would pin one
  // deploy's launcher forever while the packages it is meant to accept change
  // underneath it. /offline-arcade checks every file's sha256 against the page's
  // own catalog anyway; this keeps the check from failing for no reason.
  if (
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/dashboard") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ingest/") ||
    url.pathname.startsWith("/.well-known/") ||
    url.pathname.startsWith("/oauth/") ||
    url.pathname.startsWith("/arcade/") ||
    url.pathname === "/games-version"
  ) {
    return;
  }

  // Per-viewer pages: still never cached — but a NAVIGATION into the player's
  // own subtree gets a real answer instead of the browser's error page. See
  // `privateOfflineDoc` for which paths qualify and why the rest are left alone.
  if (isPrivatePath(url.pathname)) {
    if (req.mode === "navigate") {
      const doc = privateOfflineDoc(url.pathname);
      if (doc) event.respondWith(privatePageFallback(req, doc));
    }
    return;
  }

  // Game iframe: network-first, fall back to cached, then static fallback.
  if (url.pathname.startsWith("/game-html/")) {
    event.respondWith(networkFirstWithStaticFallback(req));
    return;
  }

  // A game file the install did not download — a game over the precache budget
  // (`scripts/lib/precache-budget.mjs`). Neither strategy below fits it:
  // `cacheFirst` would pin its first copy in `hp-runtime` for good, and
  // `networkFirst` would download a document of several megabytes again on
  // every play. See `revalidateGameFile`.
  if (url.pathname.startsWith("/games/") && !PRECACHED_PATHS.has(url.pathname)) {
    event.respondWith(revalidateGameFile(url.pathname + url.search));
    return;
  }

  // HTML navigations: network-first so updates land when online.
  if (req.mode === "navigate" || req.headers.get("accept")?.includes("text/html")) {
    event.respondWith(networkFirst(req));
    return;
  }

  // SDK bundle: stable-URL script embedded by third-party games. It is NOT
  // hashed, so cache-first would pin players to an old bundle across deploys.
  // Network-first (revalidating past the HTTP cache) so a redeployed bundle is
  // picked up on the next online load, with cache fallback when offline.
  if (url.pathname.startsWith("/sdk/")) {
    event.respondWith(networkFirstNoHttpCache(req));
    return;
  }

  // Hashed/static assets: cache-first.
  event.respondWith(cacheFirst(req));
});

// ---------- strategies ----------

/**
 * A never-cached page: straight to the network, and a precached apology if the
 * network is not there.
 *
 * THE ONE RULE. There is no `cache.put` in this function and there must never be
 * one. Every other strategy in this file warms `hp-runtime` on the way past;
 * that cache is shared by everyone using the browser profile and survives
 * deploys, so warming it with one of these responses is exactly the leak
 * `isPrivatePath` exists to prevent. The only thing this reads back is
 * `offlineDoc`, which is a static document precached at install and identical
 * for every visitor.
 *
 * The request object is passed through UNTOUCHED (not rebuilt from its URL), so
 * a navigation keeps its credentials and its `redirect: "manual"` mode — which
 * is what lets `/play/account`'s 307 into `/play/you` still be followed by the
 * browser rather than swallowed here.
 */
async function privatePageFallback(req, offlineDoc) {
  try {
    return await fetch(req);
  } catch {
    const doc = await caches.match(offlineDoc);
    if (doc) return doc;
    // The document should always be precached — `build-sw-manifest.mjs` lists it
    // unconditionally — but a page that only ever renders during a failure needs
    // its own failure answer, not a blank tab.
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Offline</title><body style="font-family:system-ui;padding:2rem"><h1>You\'re offline</h1><p>Your profile needs a connection. Reconnect and open it again.</p>',
      {
        status: 503,
        headers: { "content-type": "text/html; charset=utf-8" },
      },
    );
  }
}

async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (isCacheable(res)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    return cached || new Response(null, { status: 504 });
  }
}

/* @pure-start pickFresher */
/**
 * Of a precached response and a runtime one for the same URL, the one that
 * actually reflects the newest content. Either may be absent.
 *
 * WHY A COMPARISON AND NOT AN ORDERING. Both caches can be wrong, in opposite
 * directions, and a fixed preference picks the wrong one half the time:
 *
 *   - `hp-runtime` is never swept, so it can hold HTML from a DEPLOY AGO.
 *     That is the bug the unconditional precache-first rule below was written
 *     to fix, and it was a real one.
 *   - `hp-static-<id>` is written ONCE, by the install handler, and never
 *     refreshed for the life of the deploy. So it can hold content from before
 *     any amount of same-deploy change — an ISR page that has since
 *     regenerated, a dashboard edit, a newly tagged game. Offline never
 *     improved, however many successful online visits happened in between.
 *
 * `date` settles it, and the equivalence is exact rather than approximate:
 * `hp-static-<id>` is created fresh per BUILD_ID and its documents are fetched
 * with `cache: "reload"` at install (see `precacheRequestInit` — only hashed
 * `/_next/static/*` files skip that, and they are never compared here), so every
 * precached document is stamped at THIS deploy's install time. A runtime entry stamped later than that can only have
 * been written during this deploy — which is precisely the condition the
 * precache-first rule was reaching for. An older one is a previous deploy's and
 * still loses.
 *
 * Both dates come from the SAME origin's clock (they are server `Date` headers,
 * not local time), so a wrong client clock cannot skew the comparison.
 *
 * UNCERTAINTY FAVOURS THE PRECACHE. A missing or unparseable header on either
 * side falls back to the previous behaviour, which is the conservative
 * direction: this deploy's asset hashes are guaranteed to match its HTML.
 */
function pickFresher(precached, warm) {
  if (!precached) return warm || null;
  if (!warm) return precached;
  const at = (res) => {
    const raw = res.headers && res.headers.get && res.headers.get("date");
    const ms = raw ? Date.parse(raw) : NaN;
    return Number.isNaN(ms) ? null : ms;
  };
  const staticAt = at(precached);
  const warmAt = at(warm);
  if (staticAt === null || warmAt === null) return precached;
  return warmAt > staticAt ? warm : precached;
}
/* @pure-end */

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (isCacheable(res)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    // THE FRESHER OF THE TWO CACHED COPIES — see {@link pickFresher} for why
    // this is a comparison rather than a fixed preference, and why comparing
    // `date` is exactly equivalent to "was this written during this deploy".
    //
    // `caches.match` searches every cache in CREATION order, which cannot be
    // relied on: `hp-runtime` is created on a visitor's first-ever navigation
    // and `activate` deliberately never sweeps it (the games-version sentinel
    // and warm entries have to survive deploys), while `hp-static-<id>` is
    // rebuilt under a new key on every deploy — so from the second deploy
    // onward the runtime cache is the OLDER one and would win the search. Both
    // caches are therefore asked BY NAME and the answer decided here.
    //
    // Exact match only, so this cannot shadow a query-string document: `/?q=racing`
    // (the store page's header search) is not in either cache under that key,
    // misses here, and still reaches the loose match below.
    const staticCache = await caches.open(STATIC_CACHE);
    const runtimeCache = await caches.open(RUNTIME_CACHE);
    const [precached, warm] = await Promise.all([
      staticCache.match(req),
      runtimeCache.match(req),
    ]);
    const best = pickFresher(precached, warm);
    if (best) return best;

    // Exact first, then loose. `caches.match` is exact on the query string by
    // default and precached documents never carry one, so a navigation to
    // `/?q=racing` would otherwise miss its own cached document and fall through
    // to the offline page. Widening only on miss keeps "serve the document you
    // actually cached" true.
    //
    // Navigations ONLY. This must never reach `networkFirstWithStaticFallback`,
    // where exact matching of `/game-html/<slug>/` is load-bearing. Nor can it
    // cross-match private pages: everything `isPrivatePath` covers (`/play/you`,
    // `/play/account`, `/play/friends`, `/u/`, `/embed/`) plus `/admin`,
    // `/dashboard`, `/api/` and `/games-version` all return before this strategy
    // is reached.
    const cached = await caches.match(req);
    if (cached) return cached;
    const loose = await caches.match(req, { ignoreSearch: true });
    if (loose) return loose;

    // The precached offline document. Note the pathname still has to match
    // exactly above, so `/u/someone` and `/game/<slug>/` (the trailing-slash form
    // `skipTrailingSlashRedirect: true` keeps alive) correctly land here rather
    // than being answered with the catalog — which is what this chain was
    // rewritten for. There is deliberately no `/` fallback any more: `/` is
    // precached, so a request for it is already satisfied by the exact match.
    const offline = await caches.match("/offline");
    if (offline) return offline;

    // Synthesized offline page — Response.error() shows the browser's hard
    // network error and breaks back-button navigation.
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Offline</title><body style="font-family:system-ui;padding:2rem"><h1>You\'re offline</h1><p>This page isn\'t cached yet. Reconnect and reload.</p>',
      {
        status: 503,
        headers: { "content-type": "text/html; charset=utf-8" },
      },
    );
  }
}

// Like networkFirst, but bypasses the HTTP cache so a redeployed stable-URL
// bundle (e.g. /sdk/v1/hallpass.js — a non-hashed URL, served with
// must-revalidate) is fetched fresh instead of read from the browser's HTTP
// cache. "no-cache" revalidates
// with the server, so an unchanged bundle returns a cheap 304 while a new
// deploy returns the updated 200. Falls back to the runtime cache when offline.
async function networkFirstNoHttpCache(req) {
  try {
    const res = await fetch(req, { cache: "no-cache" });
    if (isCacheable(res)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const cached = await caches.match(req);
    if (cached) return cached;
    return new Response(null, { status: 504 });
  }
}

/* @strategy-start gameHtml */
async function networkFirstWithStaticFallback(req) {
  const url = new URL(req.url);
  const rel = url.pathname.slice("/game-html/".length).replace(/\/+$/, "");
  const [slug, ...rest] = rel.split("/");
  const staticUrl = rest.length
    ? `/games/${slug}/${rest.join("/")}`
    : `/games/${slug}/index.html`;

  let res = null;
  try {
    res = await fetch(req, { cache: "no-store", redirect: "manual" });
  } catch {
    res = null; // network unreachable — use the cache chain below.
  }

  // USABLE and CACHEABLE are two questions, and this branch used to ask only
  // the second. A staged game's files arrive `private, no-store` precisely so
  // that no device keeps them, which makes them uncacheable — but they are
  // still the right answer to THIS request. Gating the return on `isCacheable`
  // threw that 200 away and fell through to the public twin below, which a
  // staged game never has, so every tester saw a 404 in the game area.
  if (res && isUsableResponse(res)) {
    if (isCacheable(res)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  }

  // An opaqueredirect is the route's authoritative "no blob copy" answer
  // (307 to the static twin). Any runtime-cached blob copy is now stale —
  // evict it so "Reset source to default" propagates to returning clients,
  // and serve the static fallback instead of preferring the dead entry.
  if (res && res.type === "opaqueredirect") {
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.delete(req).catch(() => {});
    // A game over the precache budget has no install-time copy, and the one
    // its first play saved would never be replaced if it were preferred here.
    if (!PRECACHED_PATHS.has(staticUrl)) return revalidateGameFile(staticUrl);
    const fallback = await caches.match(staticUrl);
    if (fallback) return fallback;
    return fetchStaticFallback(staticUrl);
  }

  // Offline or transient upstream error: cached copy → static twin → network.
  // caches.match searches all caches (static + runtime + meta).
  const cached = await caches.match(req);
  if (cached) return cached;
  const fallback = await caches.match(staticUrl);
  if (fallback) return fallback;
  return fetchStaticFallback(staticUrl);
}

async function fetchStaticFallback(staticUrl) {
  try {
    const res = await fetch(staticUrl);
    if (isCacheable(res)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(staticUrl, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    return gameOfflineResponse();
  }
}

/**
 * A game file the install did NOT precache, which means a game over the
 * per-game budget in `scripts/lib/precache-budget.mjs`. Such a game is too big
 * to download again on every deploy, so it is saved the first time it is played
 * and from then on only REVALIDATED: the saved copy's `etag` goes up as
 * `If-None-Match`, and an unchanged file comes back as a bodiless 304 (checked
 * against the live CDN, which answers one for the strong and the weak, i.e.
 * compressed, form of the tag alike).
 *
 * The validator is sent by hand, with `cache: "no-store"`, rather than left to
 * the browser's HTTP cache through `cache: "no-cache"`: that cache can evict a
 * file of several megabytes whenever it likes, and would also hold a second copy
 * of it. The saved copy here is the one offline play needs anyway.
 *
 * Offline, or on any network failure, the saved copy is served — so a big game
 * still plays offline once it has been played online.
 */
async function revalidateGameFile(url) {
  const cache = await caches.open(RUNTIME_CACHE);
  const saved = await cache.match(url);
  const etag = saved ? saved.headers.get("etag") : null;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: etag ? { "if-none-match": etag } : {},
    });
    if (res.status === 304 && saved) return saved;
    if (isCacheable(res)) await cache.put(url, res.clone()).catch(() => {});
    return res;
  } catch {
    return saved || gameOfflineResponse();
  }
}

function gameOfflineResponse() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Offline</title><body style="font-family:system-ui;padding:2rem"><h1>Game unavailable offline</h1><p>Reconnect and reload to play.</p>',
    {
      status: 503,
      headers: { "content-type": "text/html; charset=utf-8" },
    },
  );
}
/* @strategy-end */

// ---------- games-version polling: refresh cache when admin uploads. ----------
async function refreshAllGameHtml() {
  const cache = await caches.open(RUNTIME_CACHE);

  // Precached game documents PLUS every /game-html/ entry the runtime cache
  // accumulated during play. Bundle assets exist only as runtime entries, and
  // skipping them would pin offline players to a torn new-index/old-assets mix
  // after a bundle update.
  const urls = new Set(PRECACHE_URLS.filter((u) => u.startsWith("/game-html/")));
  try {
    for (const req of await cache.keys()) {
      const u = new URL(req.url);
      if (
        u.origin === self.location.origin &&
        u.pathname.startsWith("/game-html/")
      ) {
        urls.add(u.pathname + u.search);
      }
    }
  } catch {
    /* enumeration is best-effort */
  }

  const tasks = [...urls].map(async (url) => {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
        headers: { "x-hp-sw": "refresh" },
      });
      if (isCacheable(res)) {
        await cache.put(url, res.clone());
      } else if (res.type === "opaqueredirect") {
        // Blob copy deleted (307 to the static twin) — drop the stale entry
        // instead of serving a removed override forever.
        await cache.delete(url);
      }
    } catch {
      /* offline — keep what we have */
    }
  });
  await Promise.allSettled(tasks);
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "CHECK_GAMES_VERSION") {
    event.waitUntil(checkGamesVersion(data.version));
  } else if (data.type === "SYNC_NOW") {
    event.waitUntil(refreshAllGameHtml());
  } else if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function checkGamesVersion(reportedVersion) {
  if (!reportedVersion) return;
  try {
    const stored = await readGamesVersion();
    if (stored === reportedVersion) return;
    await writeGamesVersion(reportedVersion);
    // Always refresh on mismatch — the previous "skip on first install" guard
    // was unreachable anyway because the meta cache survives deploys now,
    // but more importantly: a real version mismatch means stale HTML.
    await refreshAllGameHtml();
  } catch {
    /* ignore */
  }
}

async function readGamesVersion() {
  const cache = await caches.open(META_CACHE);
  const res = await cache.match(GAMES_VERSION_KEY);
  if (!res) return null;
  return (await res.text()) || null;
}

async function writeGamesVersion(value) {
  const cache = await caches.open(META_CACHE);
  await cache.put(
    GAMES_VERSION_KEY,
    new Response(value, {
      headers: { "content-type": "text/plain" },
    }),
  );
}

// ---------- push: challenge notifications ----------
//
// WHY THE PAYLOAD CARRIES TWO VERSIONS AND THIS FILE ONLY CHOOSES.
// A service worker cannot read `localStorage`, which is where the stealth
// preferences live (`hp:stealth`), and a push arrives with no tab open to ask.
// So the server sends BOTH a full and a discreet rendering (see
// `app/lib/push/payload.ts`) and this picks one by a flag the page mirrors into
// IndexedDB — which a worker CAN read.
//
// The wording itself is never reconstructed here. If it were, the discreet
// version would exist in two places and could drift in the direction that
// leaks. This file's entire share of that decision is `quiet ? a : b`.
//
// DEFAULT IS THE FULL VERSION. Discretion is opt-in from stealth settings: a
// phone is personal, and a vague notification wastes the feature for most
// people. A device that has never written the mirror gets full detail.

const PUSH_PREFS_DB = "hp-sw-prefs";
const PUSH_PREFS_STORE = "prefs";
const QUIET_KEY = "quietNotifications";

// Mirrored from `app/lib/stealth/sw-mirror.ts`, which writes it. The two names
// must match or the preference silently never applies.
function openPrefsDb() {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(PUSH_PREFS_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PUSH_PREFS_STORE)) {
          db.createObjectStore(PUSH_PREFS_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    } catch (error) {
      reject(error);
    }
  });
}

// Reads the mirrored flag. ANY failure — no IndexedDB, a private-mode block, a
// store that was never written — resolves `false`, i.e. show the full version.
// Failing to the loud default is deliberate: the quiet mode is opt-in, and
// silently applying it to everyone whose browser blocked storage would make the
// feature look broken for the majority.
async function readQuietPreference() {
  try {
    const db = await openPrefsDb();
    const value = await new Promise((resolve) => {
      try {
        const tx = db.transaction(PUSH_PREFS_STORE, "readonly");
        const request = tx.objectStore(PUSH_PREFS_STORE).get(QUIET_KEY);
        request.onsuccess = () => resolve(request.result === true);
        request.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    db.close();
    return value;
  } catch {
    return false;
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPush(event));
});

async function showPush(event) {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    // A push with no payload, or one we cannot parse. Nothing honest to show —
    // inventing a banner would be worse than staying silent.
    return;
  }
  if (!data || !data.full || !data.discreet) return;

  const quiet = await readQuietPreference();
  const copy = quiet ? data.discreet : data.full;

  await self.registration.showNotification(copy.title, {
    body: copy.body,
    // One icon for both versions: a DIFFERENT icon in quiet mode would defeat
    // the point by making the quiet notification recognisable as the quiet one.
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    // Shared tag, so four challenges while a phone is in a bag collapse into
    // one banner rather than four.
    tag: data.tag || "hallpass",
    data: { url: data.url || "/play/you/friends" },
  });
}

// The browser replaced or dropped this device's subscription (iOS does this on
// updates and reinstalls). Without a handler the server keeps sending to the old
// endpoint and nothing arrives, so re-subscribe with the same key and tell it.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const old = event.oldSubscription;
        const key = old && old.options && old.options.applicationServerKey;
        const sub =
          event.newSubscription ||
          (key
            ? await self.registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: key,
              })
            : null);
        if (!sub) return;
        await fetch("/api/v1/me/push", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sub.toJSON()),
        });
      } catch {
        // The page-side sync on the next foreground is the backstop.
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openFromNotification(event));
});

// Focus an existing HallPass tab rather than piling up new ones — someone who
// taps three notifications should end with one window, not three.
async function openFromNotification(event) {
  const target =
    (event.notification.data && event.notification.data.url) || "/play/you/friends";
  try {
    const clientList = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of clientList) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  } catch {
    try {
      await self.clients.openWindow(target);
    } catch {
      /* nothing further we can do */
    }
  }
}
