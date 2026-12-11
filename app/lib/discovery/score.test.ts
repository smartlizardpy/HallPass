import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEIGHTS,
  MIN_DEVICES,
  growthScore,
  logScale,
  returningRate,
  scoreGames,
} from "./score";
import { game, metrics } from "./test-fixtures";

describe("the scales", () => {
  it("weights sum to exactly 1, so a score is in [0, 1]", () => {
    const sum = Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });

  it("log-scales counts so a quiet game still registers", () => {
    expect(logScale(48, 48)).toBe(1);
    expect(logScale(9, 48)).toBeCloseTo(0.59, 2);
    expect(logScale(0, 48)).toBe(0);
    expect(logScale(5, 0)).toBe(0);
  });

  it("reads growth as 0.5x → 0, flat → 0.5, 2x → 1 once the prior is outweighed", () => {
    expect(growthScore(100, 100)).toBeCloseTo(0.5, 10);
    expect(growthScore(1_000_000, 500_000)).toBeCloseTo(1, 3);
    expect(growthScore(500_000, 1_000_000)).toBeCloseTo(0, 3);
  });

  it("does not let a tiny game's percentage jump beat a big game's real growth", () => {
    // 2 → 9 is +350% raw; 28 → 48 is +71% — five times apart. Smoothed, they
    // land within a few hundredths of each other, so growth alone cannot carry
    // the tiny game past the big one; popularity and devices decide.
    expect(Math.abs(growthScore(48, 28) - growthScore(9, 2))).toBeLessThan(0.05);
    expect(growthScore(1, 4)).toBeGreaterThan(0.3); // a drop of three plays is not a collapse
  });

  it("shrinks the returning rate when there are few devices", () => {
    expect(returningRate(2, 3)).toBeLessThan(returningRate(20, 40));
    expect(returningRate(0, 0)).toBe(0);
  });
});

describe("scoreGames", () => {
  const games = [game("conquest"), game("ragdoll-hoops"), game("vanta-void"), game("quiet")];
  const rows = [
    metrics("conquest", { plays7d: 200, devices7d: 60, recent72h: 90, prior72h: 60, returning7d: 25 }),
    metrics("ragdoll-hoops", { plays7d: 100, devices7d: 35, recent72h: 45, prior72h: 30, returning7d: 10 }),
    metrics("vanta-void", { plays7d: 20, devices7d: 6, recent72h: 15, prior72h: 2, returning7d: 1 }),
  ];

  it("ranks the broad, growing game above the small spike", () => {
    const scored = scoreGames(games, rows, {});
    expect(scored[0].slug).toBe("conquest");
    expect(scored.findIndex((s) => s.slug === "vanta-void")).toBeGreaterThan(
      scored.findIndex((s) => s.slug === "ragdoll-hoops"),
    );
  });

  it("scores every game it was given, unplayed ones on zeros", () => {
    const scored = scoreGames(games, rows, {});
    expect(scored).toHaveLength(4);
    const quiet = scored.find((s) => s.slug === "quiet")!;
    expect(quiet.parts.popularity).toBe(0);
    expect(quiet.parts.growth).toBe(0);
    expect(quiet.eligible).toBe(false);
    expect(quiet.reason).toBe("too-few-devices");
  });

  it("keeps every score and part in [0, 1]", () => {
    for (const s of scoreGames(games, rows, { conquest: 10_000 })) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(1);
      for (const v of Object.values(s.parts)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it(`needs ${MIN_DEVICES} devices to be eligible`, () => {
    const scored = scoreGames(
      [game("a"), game("b")],
      [metrics("a", { plays7d: 50, devices7d: MIN_DEVICES }), metrics("b", { plays7d: 50, devices7d: MIN_DEVICES - 1 })],
      {},
    );
    expect(scored.find((s) => s.slug === "a")!.eligible).toBe(true);
    expect(scored.find((s) => s.slug === "b")!.reason).toBe("too-few-devices");
  });

  it("never makes a phone-only game eligible — the banner is desktop-only", () => {
    const scored = scoreGames(
      [game("phone", { platform: "mobile" }), game("both", { platform: "both" }), game("untagged")],
      ["phone", "both", "untagged"].map((s) => metrics(s, { plays7d: 50, devices7d: 30 })),
      {},
    );
    expect(scored.find((s) => s.slug === "phone")!.reason).toBe("not-on-desktop");
    expect(scored.find((s) => s.slug === "both")!.eligible).toBe(true);
    expect(scored.find((s) => s.slug === "untagged")!.eligible).toBe(true);
  });

  it("gives the discovery lift to new and little-played games", () => {
    const scored = scoreGames(
      [game("old"), game("fresh", { isNew: true })],
      [],
      { old: 5_000, fresh: 0 },
    );
    const by = Object.fromEntries(scored.map((s) => [s.slug, s.parts.discovery]));
    expect(by.fresh).toBe(1);
    expect(by.old).toBe(0);
  });

  it("is reproducible: equal games keep the catalogue's order", () => {
    const scored = scoreGames([game("x"), game("y"), game("z")], [], {});
    expect(scored.map((s) => s.slug)).toEqual(["x", "y", "z"]);
  });
});
