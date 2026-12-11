import { describe, expect, it } from "vitest";
import { toGameMetrics } from "./metrics-rows";

describe("toGameMetrics", () => {
  it("joins the two queries on slug", () => {
    expect(
      toGameMetrics(
        [{ slug: "conquest", plays_7d: 200, devices_7d: "60", recent_72h: 90, prior_72h: 60 }],
        [{ slug: "conquest", returning: 25 }],
      ),
    ).toEqual([
      { slug: "conquest", plays7d: 200, devices7d: 60, recent72h: 90, prior72h: 60, returning7d: 25 },
    ]);
  });

  it("reads a missing column or a game nobody returned to as 0", () => {
    expect(toGameMetrics([{ slug: "a", plays_7d: 3 }], [])).toEqual([
      { slug: "a", plays7d: 3, devices7d: 0, recent72h: 0, prior72h: 0, returning7d: 0 },
    ]);
  });

  it("drops rows with no slug, and caps returning at devices", () => {
    const out = toGameMetrics(
      [{ slug: null, plays_7d: 9 }, { slug: "a", devices_7d: 2 }],
      [{ slug: "a", returning: 7 }],
    );
    expect(out).toHaveLength(1);
    expect(out[0].returning7d).toBe(2);
  });
});
