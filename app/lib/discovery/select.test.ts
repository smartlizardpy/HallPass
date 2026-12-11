import { describe, expect, it } from "vitest";
import type { GameScore } from "./score";
import { MIN_TENURE_MS, SWITCH_MARGIN, pinActive, selectFeatured, type FeaturedState } from "./select";
import { metrics } from "./test-fixtures";

const NOW = new Date("2026-12-11T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

function s(slug: string, score: number, reason: GameScore["reason"] = null): GameScore {
  return {
    slug,
    score,
    parts: { popularity: 0, devices: 0, growth: 0, returning: 0, discovery: 0 },
    metrics: metrics(slug),
    eligible: reason === null,
    reason,
  };
}

const engine = (slug: string, since: Date): FeaturedState => ({ slug, source: "engine", since, pinnedUntil: null });

describe("selectFeatured", () => {
  it("fills an empty slot with the leader", () => {
    const r = selectFeatured({ scores: [s("a", 0.8), s("b", 0.5)], current: null, state: null, now: NOW });
    expect(r).toMatchObject({ slug: "a", changed: true, reason: "filled-empty-slot" });
  });

  it("keeps the current game when nothing is eligible", () => {
    const r = selectFeatured({
      scores: [s("a", 0.8, "too-few-devices")],
      current: "b",
      state: null,
      now: NOW,
    });
    expect(r).toMatchObject({ slug: "b", changed: false, reason: "no-eligible-game", leader: null });
  });

  it("keeps the current game while it leads", () => {
    const r = selectFeatured({ scores: [s("a", 0.8), s("b", 0.5)], current: "a", state: null, now: NOW });
    expect(r).toMatchObject({ slug: "a", changed: false, reason: "already-leading" });
  });

  it("holds an engine pick for the minimum tenure, however far behind", () => {
    const r = selectFeatured({
      scores: [s("a", 0.9), s("b", 0.1)],
      current: "b",
      state: engine("b", ago(MIN_TENURE_MS - 60_000)),
      now: NOW,
    });
    expect(r).toMatchObject({ slug: "b", changed: false, reason: "min-tenure", leader: "a" });
  });

  it(`after the tenure, switches only for a ${SWITCH_MARGIN * 100}% better challenger`, () => {
    const state = engine("b", ago(MIN_TENURE_MS + 1));
    const narrow = selectFeatured({ scores: [s("a", 0.59), s("b", 0.5)], current: "b", state, now: NOW });
    expect(narrow).toMatchObject({ slug: "b", changed: false, reason: "below-margin" });
    const clear = selectFeatured({ scores: [s("a", 0.61), s("b", 0.5)], current: "b", state, now: NOW });
    expect(clear).toMatchObject({ slug: "a", changed: true, reason: "challenger-won" });
  });

  it("judges a current game that fell below the device threshold on its own score", () => {
    const state = engine("b", ago(MIN_TENURE_MS + 1));
    const r = selectFeatured({
      scores: [s("a", 0.55), s("b", 0.5, "too-few-devices")],
      current: "b",
      state,
      now: NOW,
    });
    expect(r.reason).toBe("below-margin");
  });

  it("replaces a current game that is no longer public or not on desktop, at once", () => {
    const state = engine("gone", ago(60_000));
    expect(
      selectFeatured({ scores: [s("a", 0.5)], current: "gone", state, now: NOW }),
    ).toMatchObject({ slug: "a", changed: true, reason: "current-unfeaturable" });
    expect(
      selectFeatured({
        scores: [s("a", 0.5), s("phone", 0.9, "not-on-desktop")],
        current: "phone",
        state: engine("phone", ago(60_000)),
        now: NOW,
      }),
    ).toMatchObject({ slug: "a", reason: "current-unfeaturable" });
  });

  it("treats a hand-set flag with no matching state as long enough in place", () => {
    const r = selectFeatured({
      scores: [s("a", 0.9), s("b", 0.5)],
      current: "b",
      state: engine("someone-else", ago(60_000)),
      now: NOW,
    });
    expect(r.reason).toBe("challenger-won");
  });

  describe("pins", () => {
    const pinned = (until: Date | null, since = ago(2 * 86_400_000)): FeaturedState => ({
      slug: "b",
      source: "manual",
      since,
      pinnedUntil: until,
    });

    it("holds a pin over any challenger", () => {
      const r = selectFeatured({ scores: [s("a", 1), s("b", 0)], current: "b", state: pinned(null), now: NOW });
      expect(r).toMatchObject({ slug: "b", changed: false, reason: "pinned", leader: "a" });
    });

    it("releases a pin once it ends, then applies the normal rules", () => {
      const r = selectFeatured({
        scores: [s("a", 1), s("b", 0.1)],
        current: "b",
        state: pinned(ago(1)),
        now: NOW,
      });
      expect(r.reason).toBe("challenger-won");
    });

    it("still owes a short-lived pin the minimum tenure once it ends", () => {
      const r = selectFeatured({
        scores: [s("a", 1), s("b", 0.1)],
        current: "b",
        state: pinned(ago(1), ago(60 * 60_000)),
        now: NOW,
      });
      expect(r.reason).toBe("min-tenure");
    });

    it("knows when a pin is active", () => {
      expect(pinActive(pinned(null), NOW)).toBe(true);
      expect(pinActive(pinned(new Date(NOW.getTime() + 1)), NOW)).toBe(true);
      expect(pinActive(pinned(NOW), NOW)).toBe(false);
      expect(pinActive(engine("b", NOW), NOW)).toBe(false);
      expect(pinActive(null, NOW)).toBe(false);
    });
  });
});
