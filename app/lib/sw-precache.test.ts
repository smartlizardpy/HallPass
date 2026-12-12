import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Tests for how the service worker's INSTALL fetches its precache list —
 * `precacheRequestInit`, `forEachLimited` and `installPlan` in `public/sw.js`.
 * Regression cover for INCIDENT_2026-12-12, where one device re-ran install 862
 * times and every wasted request in it was multiplied by that.
 *
 * Each is extracted from the real file by their `@pure-start`
 * markers, as in `sw-freshness.test.ts`: the worker cannot be imported, and a
 * hand-copied rule is how a test and the shipped code stop agreeing.
 */
const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

function pure<T>(name: string, exported: string = name): T {
  const block = source.match(
    new RegExp(`/\\* @pure-start ${name} \\*/([\\s\\S]*?)/\\* @pure-end \\*/`),
  );
  if (!block) {
    throw new Error(`${name} markers not found in public/sw.js — did the fixture move?`);
  }
  return new Function(`${block[1]}; return ${exported};`)() as T;
}

type Init = {
  cache: string;
  credentials: string;
  redirect: string;
  headers: Record<string, string>;
} | null;

const precacheRequestInit = pure<(url: string) => Init>("precacheRequestInit");
const forEachLimited = pure<
  <T>(items: T[], limit: number, task: (item: T) => Promise<void>) => Promise<void>
>("forEachLimited");

describe("precacheRequestInit", () => {
  it("leaves /game-html/ to activate's refresh instead of fetching it twice", () => {
    expect(precacheRequestInit("/game-html/conquest/")).toBeNull();
  });

  it("lets hashed /_next/static files come from the HTTP cache", () => {
    expect(precacheRequestInit("/_next/static/chunks/0abc.js")?.cache).toBe("default");
  });

  it.each(["/", "/offline", "/game/conquest", "/games/conquest/index.html", "/icon-192.png"])(
    "still revalidates %s past the HTTP cache (pickFresher relies on a fresh date)",
    (url) => {
      expect(precacheRequestInit(url)?.cache).toBe("reload");
    },
  );

  it("marks every install request as the worker's own", () => {
    expect(precacheRequestInit("/")?.headers["x-hp-sw"]).toBe("precache");
  });

  it("keeps same-origin credentials and follows redirects (isCacheable refuses them)", () => {
    const init = precacheRequestInit("/game/conquest");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.redirect).toBe("follow");
  });
});

describe("forEachLimited", () => {
  it("never has more than `limit` tasks in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const items = Array.from({ length: 50 }, (_, i) => i);
    await forEachLimited(items, 8, async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
    });
    expect(peak).toBe(8);
  });

  it("runs every item exactly once, even when some fail", async () => {
    const seen: number[] = [];
    await forEachLimited([1, 2, 3, 4, 5], 2, async (n) => {
      seen.push(n);
      if (n % 2 === 0) throw new Error("network");
    });
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("settles on an empty list", async () => {
    await expect(forEachLimited([], 8, async () => {})).resolves.toBeUndefined();
  });
});

type Plan = { mode: "full" | "shell"; history: number[] };
const installPlan = pure<(history: unknown, now: number) => Plan>("installPlan");
const isShellUrl = pure<(url: string) => boolean>("installPlan", "isShellUrl");

describe("installPlan", () => {
  const now = 1_797_086_602_000;
  const minute = 60_000;

  it("does a full install on a device that has not installed lately", () => {
    expect(installPlan([], now).mode).toBe("full");
    expect(installPlan([now - 11 * minute, now - 12 * minute], now).mode).toBe("full");
  });

  it("does a full install for a second install in the window (two deploys)", () => {
    expect(installPlan([now - 2 * minute], now).mode).toBe("full");
  });

  it("drops to the shell from the third install inside ten minutes", () => {
    expect(installPlan([now - 2 * minute, now - minute], now).mode).toBe("shell");
  });

  it("would have cut the incident's 862 laps to 2 full installs", () => {
    // One install every ~1.41 s for 20 minutes, history persisting.
    let history: number[] = [];
    let full = 0;
    for (let t = now; t <= now + 20 * minute; t += 1_410) {
      const plan = installPlan(history, t);
      if (plan.mode === "full") full++;
      history = plan.history;
    }
    expect(full).toBe(2);
  });

  it("records this install and keeps the history bounded", () => {
    const old = Array.from({ length: 50 }, (_, i) => now - i);
    const plan = installPlan(old, now);
    expect(plan.history.at(-1)).toBe(now);
    expect(plan.history.length).toBeLessThanOrEqual(20);
  });

  it("ignores garbage and future timestamps", () => {
    expect(installPlan("nope", now).mode).toBe("full");
    expect(installPlan([NaN, now + 5 * minute, now + 6 * minute], now).mode).toBe("full");
  });
});

describe("isShellUrl", () => {
  it.each([
    "/",
    "/offline",
    "/offline/you",
    "/offline-wifi.png",
    "/manifest.webmanifest",
    "/icon-192.png",
    "/icon-maskable-512.png",
    "/_next/static/chunks/0abc.js",
  ])("keeps %s in a shell install", (url) => {
    expect(isShellUrl(url)).toBe(true);
  });

  it.each(["/game/conquest", "/games/conquest/index.html", "/tag/retro", "/category/action", "/about"])(
    "leaves %s out of a shell install",
    (url) => {
      expect(isShellUrl(url)).toBe(false);
    },
  );
});
