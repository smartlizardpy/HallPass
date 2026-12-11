import { describe, expect, it, vi } from "vitest";
import type { Game } from "../games";
import { PUBLISH_INTERVAL_MS, runDiscovery, type EngineDeps } from "./engine";
import type { GameMetrics } from "./score";
import { MIN_TENURE_MS, type FeaturedState } from "./select";
import { game, metrics } from "./test-fixtures";

const NOW = new Date("2026-12-11T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const busy = (slug: string, n: number): GameMetrics =>
  metrics(slug, { plays7d: n, devices7d: Math.ceil(n / 3), recent72h: n / 2, prior72h: n / 3, returning7d: n / 10 });

function deps({
  games = [game("conquest"), game("blob-io", { isFeatured: true })] as Game[],
  rows = [busy("conquest", 300), busy("blob-io", 30)],
  state = null as FeaturedState | null,
  lastPublished = ago(60_000) as Date | null,
  metricsOk = true,
} = {}) {
  const d = {
    games: vi.fn(async () => games),
    metrics: vi.fn(async () =>
      metricsOk ? { ok: true as const, metrics: rows } : { ok: false as const, reason: "down", configured: true },
    ),
    lifetimePlays: vi.fn(async () => ({})),
    store: {
      getState: vi.fn(async () => state),
      setState: vi.fn(async () => {}),
      recordRun: vi.fn(async () => {}),
      lastPublishedAt: vi.fn(async () => lastPublished),
    },
    feature: vi.fn(async () => {}),
    revalidate: vi.fn(),
    now: () => NOW,
  };
  return d satisfies EngineDeps;
}

describe("runDiscovery", () => {
  it("features a clearly better game, records it, and regenerates the pages", async () => {
    const d = deps();
    const r = await runDiscovery(d);
    expect(r).toMatchObject({ ok: true, previous: "blob-io", featured: "conquest", changed: true, reason: "challenger-won" });
    expect(d.feature).toHaveBeenCalledWith("conquest");
    expect(d.store.setState).toHaveBeenCalledWith({ slug: "conquest", source: "engine", pinnedUntil: null, setBy: null });
    expect(d.store.recordRun).toHaveBeenCalledWith(expect.objectContaining({ changed: true, published: true }));
    expect(d.revalidate).toHaveBeenCalledWith({ featured: { from: "blob-io", to: "conquest" }, published: true });
  });

  it("writes and expires nothing on a dry run", async () => {
    const d = deps();
    const r = await runDiscovery(d, { dryRun: true });
    expect(r).toMatchObject({ ok: true, dryRun: true, featured: "conquest", changed: true, published: false });
    expect(d.feature).not.toHaveBeenCalled();
    expect(d.store.setState).not.toHaveBeenCalled();
    expect(d.store.recordRun).not.toHaveBeenCalled();
    expect(d.revalidate).not.toHaveBeenCalled();
  });

  it("reports a failed measurement instead of acting on it", async () => {
    const d = deps({ metricsOk: false });
    expect(await runDiscovery(d)).toEqual({ ok: false, reason: "down", configured: true });
    expect(d.store.recordRun).not.toHaveBeenCalled();
    expect(d.feature).not.toHaveBeenCalled();
  });

  it("holds an engine pick inside its tenure, and stores the run unpublished", async () => {
    const d = deps({ state: { slug: "blob-io", source: "engine", since: ago(MIN_TENURE_MS / 2), pinnedUntil: null } });
    const r = await runDiscovery(d);
    expect(r).toMatchObject({ featured: "blob-io", changed: false, reason: "min-tenure", leader: "conquest" });
    expect(d.feature).not.toHaveBeenCalled();
    expect(d.store.setState).not.toHaveBeenCalled();
    expect(d.store.recordRun).toHaveBeenCalledWith(expect.objectContaining({ published: false }));
    expect(d.revalidate).toHaveBeenCalledWith({ featured: null, published: false });
  });

  it(`publishes scores again once ${PUBLISH_INTERVAL_MS / 3_600_000} hours have passed`, async () => {
    const d = deps({
      state: { slug: "blob-io", source: "engine", since: ago(MIN_TENURE_MS / 2), pinnedUntil: null },
      lastPublished: ago(PUBLISH_INTERVAL_MS),
    });
    await runDiscovery(d);
    expect(d.revalidate).toHaveBeenCalledWith({ featured: null, published: true });
  });

  it("adopts a hand-set featured game it has no record of", async () => {
    const d = deps({ rows: [busy("conquest", 30), busy("blob-io", 30)] });
    const r = await runDiscovery(d);
    expect(r).toMatchObject({ changed: false });
    expect(d.store.setState).toHaveBeenCalledWith({ slug: "blob-io", source: "engine", pinnedUntil: null, setBy: null });
  });

  it("leaves an active pin alone, and adopts one that has ended", async () => {
    const pin = (until: Date): FeaturedState => ({ slug: "blob-io", source: "manual", since: ago(3 * 86_400_000), pinnedUntil: until });
    const held = deps({ state: pin(new Date(NOW.getTime() + 60_000)) });
    expect(await runDiscovery(held)).toMatchObject({ reason: "pinned", changed: false });
    expect(held.store.setState).not.toHaveBeenCalled();

    const ended = deps({ state: pin(ago(1)), rows: [busy("conquest", 30), busy("blob-io", 30)] });
    await runDiscovery(ended);
    expect(ended.store.setState).toHaveBeenCalledWith(expect.objectContaining({ slug: "blob-io", source: "engine" }));
  });

  it("publishes on the first ever run", async () => {
    const d = deps({ lastPublished: null, rows: [busy("conquest", 30), busy("blob-io", 30)] });
    await runDiscovery(d);
    expect(d.store.recordRun).toHaveBeenCalledWith(expect.objectContaining({ published: true }));
  });
});
