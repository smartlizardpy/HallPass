#!/usr/bin/env node
/**
 * End-to-end regression check for INCIDENT_2026-12-12: a service worker install
 * must never send the page into a reload loop, and an install must not fetch
 * what the precache rules leave out.
 *
 * Runs against a LOCAL production build only — the worker registers only when
 * NODE_ENV is production, and this must never be pointed at the live site:
 *
 *   npm run build && npx next start -p 3123
 *   BASE=http://localhost:3123 npm run e2e:sw
 *
 * Env: BASE (default http://localhost:3000; anything not localhost is refused),
 *      PLAYWRIGHT_CORE=<dir of a playwright-core package> if it is not
 *      resolvable, CHROMIUM=<path to a Chromium binary> if Playwright's own is
 *      not installed, HEADED=1.
 *
 * Checks, each printed PASS/FAIL; exit code 1 if any fails:
 *   1. FIRST VISIT DOES NOT RELOAD. A fresh profile opens /game/conquest; the
 *      worker installs and claims the page; the page must stay at ONE load.
 *      (Before the fix: two loads, every first visit.)
 *   2. ONE INSTALL, AND IT SKIPS WHAT IT SHOULD. Exactly one /sw-manifest.js
 *      fetch, no /collectibles/ page, and no /game-html/ fetched by install
 *      itself (activate's refresh, tagged `x-hp-sw: refresh`, is allowed).
 *   3. A NEW WORKER ON EVERY FETCH STILL CANNOT LOOP. /sw.js is served
 *      byte-different every time, so every update check finds a "new" worker —
 *      the reinstall-every-load condition the incident's iPad was in. The page
 *      may reload at most once in the window.
 */

import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE || "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error(`Refusing to run against ${BASE}: local production builds only.`);
  process.exit(2);
}

async function loadPlaywright() {
  const spec = process.env.PLAYWRIGHT_CORE;
  const candidates = spec
    ? [pathToFileURL(join(resolve(spec), "index.mjs")).href]
    : ["playwright-core", "playwright"];
  for (const c of candidates) {
    try {
      return await import(c);
    } catch {
      /* next */
    }
  }
  console.error("playwright-core not found. Set PLAYWRIGHT_CORE=<path to a playwright-core package dir>.");
  process.exit(2);
}

const pw = await loadPlaywright();
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch({
  headless: !process.env.HEADED,
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
});

/** Open /game/conquest in a fresh profile for `ms`, counting what happens. */
async function visit(ms, { newWorkerEveryFetch = false } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: "allow" });
  const origin = new URL(BASE).origin;
  const seen = { loads: 0, installs: 0, collectibles: 0, gameHtmlAtInstall: 0 };
  ctx.on("request", (r) => {
    const u = new URL(r.url());
    if (u.origin !== origin) return;
    if (u.pathname === "/sw-manifest.js") seen.installs++;
    if (u.pathname.startsWith("/collectibles/") && r.serviceWorker()) seen.collectibles++;
    if (
      u.pathname.startsWith("/game-html/") &&
      r.headers()["x-hp-sw"] === "precache"
    ) {
      seen.gameHtmlAtInstall++;
    }
  });
  if (newWorkerEveryFetch) {
    let n = 0;
    await ctx.route("**/sw.js", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: `${await res.text()}\n// variant ${++n}\n` });
    });
  }
  const page = await ctx.newPage();
  page.on("load", () => seen.loads++);
  await page.goto(`${BASE}/game/conquest`);
  await page.waitForTimeout(ms);
  seen.controlled = await page
    .evaluate(() => Boolean(navigator.serviceWorker.controller))
    .catch(() => null);
  await ctx.close();
  return seen;
}

let failed = 0;
function check(ok, label, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  ${JSON.stringify(detail)}`);
  if (!ok) failed++;
}

try {
  const first = await visit(15_000);
  check(first.controlled === true, "the worker installed and controls the page", first);
  check(first.loads === 1, "first visit does not reload", { loads: first.loads });
  check(first.installs === 1, "exactly one install", { installs: first.installs });
  check(first.collectibles === 0, "install fetches no collectible pages", {
    collectibles: first.collectibles,
  });
  check(first.gameHtmlAtInstall === 0, "install leaves /game-html/ to activate", {
    gameHtmlAtInstall: first.gameHtmlAtInstall,
  });

  const churn = await visit(30_000, { newWorkerEveryFetch: true });
  check(churn.loads <= 2, "a new worker on every fetch reloads the page at most once", {
    loads: churn.loads,
    installs: churn.installs,
  });
} finally {
  await browser.close();
}

process.exit(failed ? 1 : 0);
