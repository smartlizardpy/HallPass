import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FeaturedState } from "@/app/lib/discovery/select";

const h = vi.hoisted(() => ({
  state: null as FeaturedState | null,
  setState: vi.fn(),
  run: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${decodeURIComponent(url)}`);
  },
}));
vi.mock("@/app/lib/auth", () => ({ requireRole: async () => ({ email: "a@x" }) }));
vi.mock("@/app/lib/discovery", () => ({
  discoveryStore: { getState: async () => h.state, setState: h.setState },
}));
vi.mock("@/app/lib/discovery/run", () => ({ runDiscoveryLive: h.run }));

import { runNowAction, unpinAction } from "./actions";

beforeEach(() => {
  h.state = null;
  h.setState.mockReset();
  h.run.mockReset();
});

describe("discovery actions", () => {
  it("ends a manual pin by handing the same game to the engine", async () => {
    h.state = { slug: "conquest", source: "manual", since: new Date(0), pinnedUntil: null };
    await expect(unpinAction()).rejects.toThrow(/ok=Pin ended/);
    expect(h.setState).toHaveBeenCalledWith({ slug: "conquest", source: "engine", pinnedUntil: null, setBy: null });
  });

  it("leaves an engine pick alone", async () => {
    h.state = { slug: "conquest", source: "engine", since: new Date(0), pinnedUntil: null };
    await expect(unpinAction()).rejects.toThrow(/ok=/);
    expect(h.setState).not.toHaveBeenCalled();
  });

  it("reports what a run did, in words", async () => {
    h.run.mockResolvedValue({ ok: true, changed: false, featured: "conquest", reason: "below-margin" });
    await expect(runNowAction()).rejects.toThrow(/ok=Kept conquest\. A better game exists, but not by the 20%/);
  });

  it("reports a run that could not measure as an error", async () => {
    h.run.mockResolvedValue({ ok: false, reason: "PostHog query failed", configured: true });
    await expect(runNowAction()).rejects.toThrow(/error=PostHog query failed/);
  });
});
