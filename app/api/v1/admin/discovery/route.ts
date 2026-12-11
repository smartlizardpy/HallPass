/**
 * The featured-game engine — `POST /api/v1/admin/discovery`.
 *
 * Runs one pass of `app/lib/discovery/engine.ts`: measure organic play in
 * PostHog, score every public game, choose the featured one, store the run.
 * Driven hourly by `.github/workflows/discovery.yml` through
 * `scripts/run-discovery.mjs`.
 *
 * Server-to-server, like the alerts routes: NO CORS headers, and gated by the
 * same secret (`ALERTS_SECRET`, falling back as `alerts/guard.ts` documents),
 * so the scheduled job needs nothing new provisioned. The runner decides
 * nothing; it can only ask for a run, and the brakes in `select.ts` make a
 * repeated or early run harmless.
 *
 * Body (optional JSON): `{ "dryRun": true }` measures and chooses but writes
 * and expires nothing.
 *
 * ── A BROKEN RUN IS LOUD ───────────────────────────────────────────────────
 * 503 when PostHog cannot be read and 500 when the database write fails, so
 * the scheduled run goes red. An engine that quietly did nothing every hour
 * would look exactly like one whose current pick keeps winning.
 *
 * The answer carries the top of the ranking, so the Actions log says why each
 * run did what it did; the full breakdown is on the dashboard.
 */

import { alertsAuthGate, alertsError } from "@/app/lib/alerts/http";
import { runDiscoveryLive } from "@/app/lib/discovery/run";

export async function POST(req: Request): Promise<Response> {
  const denied = alertsAuthGate(req.headers);
  if (denied) return denied;

  let dryRun = false;
  const text = await req.text();
  if (text.trim()) {
    try {
      dryRun = (JSON.parse(text) as { dryRun?: unknown })?.dryRun === true;
    } catch {
      return alertsError("Body must be JSON, e.g. {\"dryRun\": true}.", 400);
    }
  }

  let report;
  try {
    report = await runDiscoveryLive({ dryRun });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("Discovery run failed:", reason);
    return alertsError(`Discovery run failed: ${reason}`, 500);
  }
  if (!report.ok) return alertsError(report.reason, 503);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { scores, ...summary } = report;
  return Response.json(summary, { status: 200 });
}
