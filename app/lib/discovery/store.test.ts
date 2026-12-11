import { describe, expect, it } from "vitest";
import type { NeonQueryFunction } from "@neondatabase/serverless";
import { createDiscoveryStore } from "./store";

function makeFakeSql(results: Record<string, unknown>[][] = []) {
  const calls: { text: string; values: unknown[] }[] = [];
  let i = 0;
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("?"), values });
    return Promise.resolve(results[i++] ?? []);
  };
  return { sql: fn as unknown as NeonQueryFunction<false, false>, calls };
}

describe("discovery store", () => {
  it("reads no state before the first write", async () => {
    const { sql } = makeFakeSql([[]]);
    expect(await createDiscoveryStore(sql).getState()).toBeNull();
  });

  it("reads a manual pin with its end, and ignores pinned_until on an engine pick", async () => {
    const { sql } = makeFakeSql([
      [{ slug: "conquest", source: "manual", since: "2026-12-10T00:00:00Z", pinned_until: "2026-12-12T00:00:00Z" }],
      [{ slug: "conquest", source: "engine", since: "2026-12-10T00:00:00Z", pinned_until: "2026-12-12T00:00:00Z" }],
    ]);
    const store = createDiscoveryStore(sql);
    expect(await store.getState()).toEqual({
      slug: "conquest",
      source: "manual",
      since: new Date("2026-12-10T00:00:00Z"),
      pinnedUntil: new Date("2026-12-12T00:00:00Z"),
      setBy: null,
    });
    expect((await store.getState())!.pinnedUntil).toBeNull();
  });

  it("refuses a row it cannot read rather than inventing a state", async () => {
    const { sql } = makeFakeSql([[{ slug: "x", source: "robot", since: "2026-12-10T00:00:00Z" }]]);
    expect(await createDiscoveryStore(sql).getState()).toBeNull();
  });

  it("restarts `since` only when the featured game changes", async () => {
    const { sql, calls } = makeFakeSql();
    await createDiscoveryStore(sql).setState({ slug: "a", source: "engine", pinnedUntil: null, setBy: null });
    expect(calls[0].text).toContain("CASE WHEN featured_state.slug = EXCLUDED.slug");
    expect(calls[0].values).toEqual(["a", "engine", null, null]);
  });

  it("never stores a pin end on an engine pick", async () => {
    const { sql, calls } = makeFakeSql();
    await createDiscoveryStore(sql).setState({
      slug: "a",
      source: "engine",
      pinnedUntil: new Date("2026-12-12T00:00:00Z"),
      setBy: null,
    });
    expect(calls[0].values[2]).toBeNull();
  });

  it("stores a run as JSON and prunes old ones", async () => {
    const { sql, calls } = makeFakeSql();
    await createDiscoveryStore(sql).recordRun({
      featuredSlug: "a",
      leaderSlug: "a",
      changed: false,
      reason: "already-leading",
      published: true,
      scores: [],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].values).toEqual(["a", "a", false, "already-leading", true, "[]"]);
    expect(calls[1].text).toContain("DELETE FROM discovery_runs");
  });

  it("reads published scores as numbers, skipping junk", async () => {
    const { sql } = makeFakeSql([
      [
        { slug: "a", score: "0.71" },
        { slug: "b", score: null },
        { slug: null, score: 0.3 },
      ],
    ]);
    expect(await createDiscoveryStore(sql).publishedScores()).toEqual({ a: 0.71 });
  });
});
