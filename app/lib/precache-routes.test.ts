import { describe, expect, it } from "vitest";

import {
  isPrecacheableRoute,
  MAX_PRECACHE_URLS,
  precacheSizeError,
} from "../../scripts/lib/precache-routes.mjs";

/**
 * Tests for the install-time precache route rule in
 * `scripts/lib/precache-routes.mjs`, which `scripts/build-sw-manifest.mjs`
 * applies to every prerendered route. Each exclusion is documented at its line
 * in that file; these pin that the rule still says what the docblocks say.
 */
describe("isPrecacheableRoute", () => {
  it.each([
    "/",
    "/offline",
    "/game/conquest",
    "/category/action",
    "/tag/retro",
    "/about",
  ])("allows the public page %s", (route) => {
    expect(isPrecacheableRoute(route)).toBe(true);
  });

  it.each([
    ["/_not-found", "framework internals"],
    ["/admin", "admin"],
    ["/admin/games", "admin"],
    ["/dashboard", "dashboard"],
    ["/api/v1/me", "API"],
    ["/play", "the player's own pages"],
    ["/play/account", "a redirect into the player's own pages"],
    ["/play/friends", "a redirect into the player's own pages"],
    ["/c/ABCD", "challenge links"],
    ["/i/ABCD", "game invites"],
    ["/opengraph-image", "social cards"],
    ["/category/action/opengraph-image-1a2b3c", "social cards"],
    ["/twitter-image", "social cards"],
    ["/favicon.ico", "favicon"],
  ])("excludes %s (%s)", (route) => {
    expect(isPrecacheableRoute(route)).toBe(false);
  });
});

describe("collectible card pages", () => {
  it("are never precached (INCIDENT_2026-12-12: 127 of every install's URLs)", () => {
    expect(isPrecacheableRoute("/collectibles/neon-fox")).toBe(false);
  });

  it("does not catch the binder or other pages that merely start alike", () => {
    expect(isPrecacheableRoute("/collection")).toBe(true);
  });
});

describe("precacheSizeError", () => {
  const urls = (n: number) => Array.from({ length: n }, (_, i) => `/tag/t${i}`);

  it("accepts a list at the cap", () => {
    expect(precacheSizeError(urls(MAX_PRECACHE_URLS))).toBeNull();
  });

  it("rejects a list over the cap and says where the URLs come from", () => {
    const err = precacheSizeError(urls(MAX_PRECACHE_URLS + 1));
    expect(err).toContain(`${MAX_PRECACHE_URLS + 1} URLs`);
    expect(err).toContain("/tag:");
  });
});
