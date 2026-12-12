import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Tests for how the service worker's INSTALL fetches its precache list —
 * `precacheRequestInit` and `forEachLimited` in `public/sw.js`. Regression
 * cover for INCIDENT_2026-12-12, where one device re-ran install 862 times and
 * every wasted request in it was multiplied by that.
 *
 * Both functions are extracted from the real file by their `@pure-start`
 * markers, as in `sw-freshness.test.ts`: the worker cannot be imported, and a
 * hand-copied rule is how a test and the shipped code stop agreeing.
 */
const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

function pure<T>(name: string): T {
  const block = source.match(
    new RegExp(`/\\* @pure-start ${name} \\*/([\\s\\S]*?)/\\* @pure-end \\*/`),
  );
  if (!block) {
    throw new Error(`${name} markers not found in public/sw.js — did the fixture move?`);
  }
  return new Function(`${block[1]}; return ${name};`)() as T;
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
