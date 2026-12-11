#!/usr/bin/env node
/**
 * HallPass — ask the live site to run the featured-game engine once.
 *
 * `.github/workflows/discovery.yml` runs this every hour. Like
 * `check-alerts.mjs` it is deliberately thin: one authenticated POST, then
 * print what the site did. Every rule — the scores, the 12-hour minimum, the
 * 20% margin, pins — lives in `app/lib/discovery/`, where there are tests, and
 * runs on the deployment it is judging, not on whatever this checkout is.
 *
 * Any failure (no secret, wrong secret, PostHog unreadable, database write
 * failed, site down) exits non-zero and turns the run red. An engine that
 * failed quietly every hour would look exactly like one whose pick keeps
 * winning.
 *
 * Environment:
 *   ALERTS_SECRET      required. The same secret the deployment holds.
 *   HALLPASS_SITE_URL  optional. Defaults to the production origin below.
 *
 * Usage:
 *   node scripts/run-discovery.mjs             run, and change the featured game if due
 *   node scripts/run-discovery.mjs --dry-run   measure and choose; change nothing
 */

import { appendFileSync } from "node:fs";

/** Matches `app/lib/site.ts`. Overridable for a preview deployment. */
const DEFAULT_SITE_URL = "https://www.hallpass.games";

const siteUrl = (process.env.HALLPASS_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");
const secret = (process.env.ALERTS_SECRET || "").trim();
const dryRun = process.argv.includes("--dry-run");

/** Two PostHog queries and a few writes; give up rather than hang the job. */
const TIMEOUT_MS = 45_000;

function fail(message) {
  console.log(`::error::${message}`);
  console.error(`\n${message}`);
  process.exit(1);
}

function summarise(lines) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  } catch {
    /* summary is best-effort */
  }
}

if (!secret) {
  fail(
    "ALERTS_SECRET is not set. Add it as a repository secret (Settings → Secrets → Actions) " +
      "with the same value as ALERTS_SECRET on the deployment.",
  );
}

let res;
try {
  res = await fetch(`${siteUrl}/api/v1/admin/discovery`, {
    method: "POST",
    headers: {
      // In a header, never the URL: query strings end up in proxy and CI logs.
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ dryRun }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
} catch (error) {
  fail(`POST /api/v1/admin/discovery could not be reached: ${error.message}`);
}

const text = await res.text();
let body = null;
try {
  body = JSON.parse(text);
} catch {
  /* reported below */
}
if (!res.ok) fail(`POST /api/v1/admin/discovery answered ${res.status}: ${body?.error ?? text.slice(0, 300)}`);
if (!body) fail("POST /api/v1/admin/discovery answered something that is not JSON.");

const verdict = body.changed
  ? `${dryRun ? "Would feature" : "Featured"} ${body.featured} (was ${body.previous ?? "nothing"})`
  : `Kept ${body.featured ?? "nothing"}`;

console.log(`HallPass discovery — ${siteUrl}${dryRun ? " (dry run)" : ""}`);
console.log(`  ${verdict} — ${body.reason}`);
console.log(`  leader        ${body.leader ?? "(no eligible game)"}`);
console.log(`  published     ${body.published ? "yes" : "no"}`);
console.log("  top of the ranking:");
for (const line of body.top ?? []) {
  console.log(`    ${line.eligible ? " " : "×"} ${String(line.score.toFixed(3)).padStart(6)}  ${line.slug}`);
}
console.log("  (× = not eligible to be featured: too few devices, or not playable on desktop)");

summarise([
  `### HallPass discovery${dryRun ? " — dry run" : ""}`,
  "",
  `**${verdict}** — \`${body.reason}\``,
  "",
  "| | Score | Game |",
  "| --- | ---: | --- |",
  ...(body.top ?? []).map((l) => `| ${l.eligible ? "" : "×"} | ${l.score.toFixed(3)} | ${l.slug} |`),
]);
