import { describe, expect, it } from "vitest";

import {
  claimSelfReload,
  SELF_RELOAD_COOLDOWN_MS,
  SELF_RELOAD_KEY,
  shouldReloadOnControllerChange,
  type ReloadSlotStore,
} from "./sw-reload";

/**
 * Regression tests for INCIDENT 2026-12-12: a page that reloaded on every
 * service-worker `controllerchange` looped 700 times on one device. See
 * `sw-reload.ts` for the three rules these pin.
 */

function memoryStore(initial: Record<string, string> = {}): ReloadSlotStore & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

const throwing: ReloadSlotStore = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("SecurityError");
  },
};

/** Accepts writes, remembers nothing — a full or ephemeral store. */
const forgetful: ReloadSlotStore = {
  getItem: () => null,
  setItem: () => {},
};

describe("shouldReloadOnControllerChange", () => {
  it("never reloads when the page had no worker at load (a first install)", () => {
    expect(shouldReloadOnControllerChange(false)).toBe(false);
  });

  it("reloads when an existing worker is being replaced (a real update)", () => {
    expect(shouldReloadOnControllerChange(true)).toBe(true);
  });
});

describe("claimSelfReload", () => {
  const now = 1_797_086_602_000;

  it("allows the first reload and stamps the slot", () => {
    const s = memoryStore();
    expect(claimSelfReload([s], now)).toBe(true);
    expect(s.data[SELF_RELOAD_KEY]).toBe(String(now));
  });

  it("refuses a second reload inside the cooldown", () => {
    const s = memoryStore();
    expect(claimSelfReload([s], now)).toBe(true);
    expect(claimSelfReload([s], now + 1_500)).toBe(false);
    expect(claimSelfReload([s], now + SELF_RELOAD_COOLDOWN_MS - 1)).toBe(false);
  });

  it("caps the incident's 20 minutes of asking at 2 reloads, not 700", () => {
    // The iPad's reloaded document asked again every ~1.74 s from 14:43:22 to
    // 15:03:24 UTC. With the guard, only the first ask and the one after the
    // 10-minute cooldown are granted.
    const s = memoryStore();
    let granted = 0;
    for (let t = 0; t <= 20 * 60_000; t += 1_740) {
      if (claimSelfReload([s], now + t)) granted++;
    }
    expect(granted).toBe(2);
  });

  it("allows another reload once the cooldown has passed", () => {
    const s = memoryStore({ [SELF_RELOAD_KEY]: String(now) });
    expect(claimSelfReload([s], now + SELF_RELOAD_COOLDOWN_MS)).toBe(true);
  });

  it("fails closed when storage throws", () => {
    expect(claimSelfReload([throwing], now)).toBe(false);
  });

  it("fails closed when storage forgets what it was told", () => {
    expect(claimSelfReload([forgetful], now)).toBe(false);
  });

  it("fails closed with no stores at all", () => {
    expect(claimSelfReload([null, undefined], now)).toBe(false);
  });

  it("falls back to the next store when the first is blocked", () => {
    const session = memoryStore();
    expect(claimSelfReload([throwing, session], now)).toBe(true);
    expect(claimSelfReload([throwing, session], now + 1_000)).toBe(false);
  });

  it("treats a garbage stamp as no stamp", () => {
    const s = memoryStore({ [SELF_RELOAD_KEY]: "not-a-number" });
    expect(claimSelfReload([s], now)).toBe(true);
  });

  it("keeps the key the stale-build reload already used, so existing stamps still count", () => {
    expect(SELF_RELOAD_KEY).toBe("hp:stale-reload-at");
  });
});
