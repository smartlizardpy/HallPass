/**
 * HallPass dashboard — DISCOVERY: how the featured game is chosen.
 *
 * Read-only for every dashboard role; the two controls (run now, end a pin)
 * render only for a role that `canEditSite`, and their actions enforce that
 * themselves. Everything here is read from what the engine STORED
 * (`discovery_runs`, `featured_state`), not measured on page load, so opening
 * the page costs no PostHog query and shows exactly what each run saw.
 *
 * Each read fails soft: before migration 054 is applied, or with the database
 * down, the page says so instead of erroring.
 */

import type { Metadata } from "next";
import { requireRole } from "@/app/lib/auth";
import { canEditSite, DASHBOARD_MIN_ROLE } from "@/app/lib/permissions";
import { resolveGames } from "@/app/lib/games-store";
import { discoveryStore } from "@/app/lib/discovery";
import type { ScorePoint, StoredRun } from "@/app/lib/discovery/store";
import { DEFAULT_WEIGHTS, MIN_DEVICES, type ScoreWeights } from "@/app/lib/discovery/score";
import { MIN_TENURE_MS, SWITCH_MARGIN, pinActive, type FeaturedState } from "@/app/lib/discovery/select";
import { INELIGIBLE_LABEL, PART_LABEL, REASON_LABEL } from "@/app/lib/discovery/labels";
import { DashHeader } from "../_ui/DashHeader";
import { Section } from "../_ui/Section";
import { runNowAction, unpinAction } from "./actions";
import { ScoreHistory } from "./_ui/ScoreHistory";

export const metadata: Metadata = {
  title: "Discovery",
  description: "How the featured game is chosen, and every game's score.",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<{ ok?: string | string[]; error?: string | string[] }>;

const RUNS_SHOWN = 24;
const HISTORY_DAYS = 7;
const HISTORY_SERIES = 5;
const PARTS = Object.keys(DEFAULT_WEIGHTS) as (keyof ScoreWeights)[];

function asString(value: string | string[] | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] : value;
}

const when = (d: Date) =>
  d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
const short = (d: Date) =>
  d.toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const pct = (x: number) => `${Math.round(x * 100)}`;

async function soft<T>(p: Promise<T>, fallback: T): Promise<{ value: T; failed: boolean }> {
  try {
    return { value: await p, failed: false };
  } catch {
    return { value: fallback, failed: true };
  }
}

/** Runs → chart rows for the `series` slugs, one row per run. */
function historyRows(points: ScorePoint[], slugs: Set<string>) {
  const byRun = new Map<number, Record<string, string | number>>();
  for (const p of points) {
    if (!slugs.has(p.slug)) continue;
    const key = p.ranAt.getTime();
    const row = byRun.get(key) ?? { at: short(p.ranAt) };
    row[p.slug] = Math.round(p.score * 1000) / 1000;
    byRun.set(key, row);
  }
  return [...byRun.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
}

export default async function DiscoveryPage({ searchParams }: { searchParams: SearchParams }) {
  const { role } = await requireRole(DASHBOARD_MIN_ROLE);
  const mayEdit = canEditSite(role);

  const [games, state, runs, history] = await Promise.all([
    resolveGames(),
    soft<FeaturedState | null>(discoveryStore.getState(), null),
    soft<StoredRun[]>(discoveryStore.recentRuns(RUNS_SHOWN), []),
    soft<ScorePoint[]>(discoveryStore.scoreHistory(HISTORY_DAYS), []),
  ]);
  const sp = await searchParams;
  const ok = asString(sp.ok);
  const error = asString(sp.error);

  const title = (slug: string | null) =>
    slug ? (games.find((g) => g.slug === slug)?.title ?? slug) : "—";
  const featured = games.find((g) => g.isFeatured) ?? null;
  const now = new Date();
  const current = state.value && featured && state.value.slug === featured.slug ? state.value : null;
  const pinned = pinActive(current, now);
  const latest = runs.value[0] ?? null;
  const unavailable = state.failed || runs.failed;

  const top = (latest?.scores ?? []).slice(0, HISTORY_SERIES).map((s) => s.slug);
  const series = top.map((slug) => ({ slug, title: title(slug) }));
  const rows = historyRows(history.value, new Set(top));

  return (
    <>
      <DashHeader
        title="Discovery"
        subtitle="The featured game is chosen every hour from what players are actually playing."
        action={
          mayEdit ? (
            <form action={runNowAction}>
              <button
                type="submit"
                className="rounded-full bg-brand px-5 py-2 text-sm font-extrabold text-white hover:bg-brand-600"
              >
                Run now
              </button>
            </form>
          ) : null
        }
      />

      {ok && (
        <p className="mb-6 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{ok}</p>
      )}
      {error && (
        <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>
      )}
      {unavailable && (
        <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The engine&apos;s tables could not be read. If this is a new deployment, apply migration{" "}
          <code>054_discovery.sql</code> with <code>npm run migrate</code>.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Featured now" className="lg:col-span-2">
          <div className="text-2xl font-black">{featured?.title ?? "Nothing"}</div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Chosen by</dt>
            <dd>
              {current
                ? current.source === "manual"
                  ? `Hand${current.setBy ? ` (${current.setBy})` : ""}${pinned ? "" : ", pin ended"}`
                  : "The engine"
                : "Not recorded yet — the next run takes it over"}
            </dd>
            {current && (
              <>
                <dt className="text-muted">Featured since</dt>
                <dd>{when(current.since)}</dd>
              </>
            )}
            {current?.source === "manual" && (
              <>
                <dt className="text-muted">Pinned until</dt>
                <dd>{current.pinnedUntil ? when(current.pinnedUntil) : "Unpinned by hand"}</dd>
              </>
            )}
            {latest && (
              <>
                <dt className="text-muted">Last run</dt>
                <dd>
                  {when(latest.ranAt)} — {REASON_LABEL[latest.reason] ?? latest.reason}
                </dd>
                <dt className="text-muted">Top game</dt>
                <dd>{title(latest.leaderSlug)}</dd>
              </>
            )}
          </dl>
          {mayEdit && pinned && (
            <form action={unpinAction} className="mt-4">
              <button
                type="submit"
                className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-bold text-foreground-2 hover:bg-surface-2"
              >
                End the pin — go back to automatic
              </button>
            </form>
          )}
        </Section>

        <Section title="The rules">
          <ul className="space-y-1.5 text-sm text-foreground-2">
            <li>
              Score ={" "}
              {PARTS.map((p) => `${pct(DEFAULT_WEIGHTS[p])}% ${PART_LABEL[p].toLowerCase()}`).join(" + ")}
              , from the last 7 days.
            </li>
            <li>Plays that came from the featured banner are not counted.</li>
            <li>To be featured: at least {MIN_DEVICES} players, and playable on desktop.</li>
            <li>
              A featured game stays at least {MIN_TENURE_MS / 3_600_000} hours; a replacement must score{" "}
              {pct(SWITCH_MARGIN)}% higher.
            </li>
            <li>Picking a game on Curation pins it until the pin ends.</li>
          </ul>
        </Section>
      </div>

      <Section title="Scores" subtitle={latest ? `as of ${when(latest.ranAt)}` : undefined} className="mt-6">
        {latest ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Game</th>
                  <th className="py-2 pr-3 text-right">Score</th>
                  {PARTS.map((p) => (
                    <th key={p} className="py-2 pr-3 text-right" title={`${pct(DEFAULT_WEIGHTS[p])}% of the score`}>
                      {PART_LABEL[p]}
                    </th>
                  ))}
                  <th className="py-2 pr-3 text-right">Plays 7d</th>
                  <th className="py-2 pr-3 text-right">Players 7d</th>
                  <th className="py-2 pr-3 text-right">3 days vs week before</th>
                  <th className="py-2">Eligible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {latest.scores.map((s, i) => (
                  <tr key={s.slug} className={s.slug === latest.featuredSlug ? "bg-brand-50" : undefined}>
                    <td className="py-1.5 pr-3 text-muted">{i + 1}</td>
                    <td className="py-1.5 pr-3 font-semibold">{title(s.slug)}</td>
                    <td className="py-1.5 pr-3 text-right font-bold tabular-nums">{s.score.toFixed(3)}</td>
                    {PARTS.map((p) => (
                      <td key={p} className="py-1.5 pr-3 text-right tabular-nums text-foreground-2">
                        {pct(s.parts[p])}
                      </td>
                    ))}
                    <td className="py-1.5 pr-3 text-right tabular-nums">{s.metrics.plays7d}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{s.metrics.devices7d}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">
                      {s.metrics.recent72h} / {s.metrics.prior72h}
                    </td>
                    <td className="py-1.5 text-xs">
                      {s.eligible ? "Yes" : (INELIGIBLE_LABEL[s.reason!] ?? s.reason)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">
              Signal columns are each game&apos;s 0–100 reading before weighting. Plays and players count
              organic plays only.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">No run yet. The hourly job will make the first one{mayEdit ? ", or press Run now" : ""}.</p>
        )}
      </Section>

      <Section title="Score history" subtitle={`top ${HISTORY_SERIES}, last ${HISTORY_DAYS} days (UTC)`} className="mt-6">
        {rows.length > 1 ? (
          <ScoreHistory rows={rows} series={series} />
        ) : (
          <p className="text-sm text-muted">A history appears after a couple of runs.</p>
        )}
      </Section>

      <Section title="Recent runs" className="mt-6">
        {runs.value.length === 0 ? (
          <p className="text-sm text-muted">No runs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">Featured</th>
                  <th className="py-2 pr-3">Top game</th>
                  <th className="py-2 pr-3">Why</th>
                  <th className="py-2">Published</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {runs.value.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{when(r.ranAt)}</td>
                    <td className="py-1.5 pr-3 font-semibold">
                      {title(r.featuredSlug)}
                      {r.changed && <span className="ml-2 rounded-full bg-brand-50 px-2 text-xs text-brand">new</span>}
                    </td>
                    <td className="py-1.5 pr-3">{title(r.leaderSlug)}</td>
                    <td className="py-1.5 pr-3 text-foreground-2">{REASON_LABEL[r.reason] ?? r.reason}</td>
                    <td className="py-1.5">{r.published ? "Yes" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
