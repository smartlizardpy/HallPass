import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/app/lib/discovery/run", () => ({ runDiscoveryLive: mocks.run }));

import { POST } from "./route";

const SECRET = "test-discovery-secret";
const req = (body?: string, auth = `Bearer ${SECRET}`) =>
  new Request("https://example.test/api/v1/admin/discovery", {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
    body,
  });

const OK = {
  ok: true,
  dryRun: false,
  previous: "blob-io",
  featured: "conquest",
  changed: true,
  reason: "challenger-won",
  leader: "conquest",
  published: true,
  top: [{ slug: "conquest", score: 0.8, eligible: true }],
  scores: [{ slug: "conquest" }],
};

beforeEach(() => {
  vi.stubEnv("ALERTS_SECRET", SECRET);
  mocks.run.mockReset().mockResolvedValue(OK);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/v1/admin/discovery", () => {
  it("401s a wrong secret and never runs", async () => {
    const res = await POST(req(undefined, "Bearer nope"));
    expect(res.status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("runs for real by default, and leaves the full breakdown out of the answer", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(mocks.run).toHaveBeenCalledWith({ dryRun: false });
    const body = await res.json();
    expect(body).toMatchObject({ featured: "conquest", changed: true });
    expect(body.scores).toBeUndefined();
  });

  it("passes a dry run through", async () => {
    await POST(req(JSON.stringify({ dryRun: true })));
    expect(mocks.run).toHaveBeenCalledWith({ dryRun: true });
  });

  it("400s a body that is not JSON", async () => {
    expect((await POST(req("dry"))).status).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("503s when PostHog cannot be read, so the scheduled run goes red", async () => {
    mocks.run.mockResolvedValue({ ok: false, reason: "PostHog query failed", configured: true });
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("PostHog query failed");
  });

  it("500s when a write throws", async () => {
    mocks.run.mockRejectedValue(new Error("relation \"featured_state\" does not exist"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("featured_state");
  });
});
