// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_AGE_MS, markPlaySource, takePlaySource } from "./play-source";

describe("play source hand-off", () => {
  beforeEach(() => window.sessionStorage.clear());

  it("reads a play with no note as organic", () => {
    expect(takePlaySource("conquest")).toBe("organic");
  });

  it("attributes the next play of the marked slug to the banner, once", () => {
    markPlaySource("conquest", "featured", 1_000);
    expect(takePlaySource("conquest", 2_000)).toBe("featured");
    // Consumed: a replay is the player's own choice.
    expect(takePlaySource("conquest", 3_000)).toBe("organic");
  });

  it("leaves the note in place for a different slug", () => {
    markPlaySource("conquest", "featured", 1_000);
    expect(takePlaySource("blob-io", 2_000)).toBe("organic");
    expect(takePlaySource("conquest", 3_000)).toBe("featured");
  });

  it("treats a stale note as organic and clears it", () => {
    markPlaySource("conquest", "featured", 0);
    expect(takePlaySource("conquest", MAX_AGE_MS + 1)).toBe("organic");
    expect(window.sessionStorage.length).toBe(0);
  });

  it("treats a note from the future (clock change) as organic", () => {
    markPlaySource("conquest", "featured", 10_000);
    expect(takePlaySource("conquest", 5_000)).toBe("organic");
  });

  it("survives a garbled note", () => {
    window.sessionStorage.setItem("hp:play-source", "{not json");
    expect(takePlaySource("conquest")).toBe("organic");
  });
});
