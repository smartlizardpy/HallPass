import { describe, expect, it } from "vitest";

import { isPrecacheableRoute } from "../../scripts/lib/precache-routes.mjs";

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
