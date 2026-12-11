import { describe, expect, it } from "vitest";
import { DEFAULT_PIN, PIN_OPTIONS, pinEnd } from "./pins";

const NOW = new Date("2026-12-11T12:00:00Z");

describe("pinEnd", () => {
  it("ends a timed pin that long from now", () => {
    expect(pinEnd("24h", NOW)).toEqual(new Date("2026-12-12T12:00:00Z"));
    expect(pinEnd("7d", NOW)).toEqual(new Date("2026-12-18T12:00:00Z"));
  });

  it("gives an open-ended pin no end", () => {
    expect(pinEnd("forever", NOW)).toBeNull();
  });

  it("refuses anything that is not an option", () => {
    expect(pinEnd("1y", NOW)).toBeUndefined();
    expect(pinEnd(null, NOW)).toBeUndefined();
  });

  it("defaults to a pin that ends", () => {
    expect(PIN_OPTIONS.find((o) => o.value === DEFAULT_PIN)!.ms).not.toBeNull();
  });
});
