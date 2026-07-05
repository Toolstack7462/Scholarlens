import { describe, expect, it } from "vitest";
import { rateLimit } from "@/lib/ratelimit";

describe("rateLimit", () => {
  it("allows up to the limit within the window, then blocks", () => {
    const key = "test-user-a";
    const t0 = 1_000_000;
    expect(rateLimit(key, 3, 60_000, t0).ok).toBe(true);
    expect(rateLimit(key, 3, 60_000, t0 + 1).ok).toBe(true);
    expect(rateLimit(key, 3, 60_000, t0 + 2).ok).toBe(true);
    const blocked = rateLimit(key, 3, 60_000, t0 + 3);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("frees capacity once the window slides past old hits", () => {
    const key = "test-user-b";
    const t0 = 2_000_000;
    rateLimit(key, 2, 10_000, t0);
    rateLimit(key, 2, 10_000, t0 + 1);
    expect(rateLimit(key, 2, 10_000, t0 + 2).ok).toBe(false);
    expect(rateLimit(key, 2, 10_000, t0 + 10_001).ok).toBe(true);
  });

  it("tracks keys independently", () => {
    const t0 = 3_000_000;
    expect(rateLimit("user-c", 1, 60_000, t0).ok).toBe(true);
    expect(rateLimit("user-d", 1, 60_000, t0).ok).toBe(true);
    expect(rateLimit("user-c", 1, 60_000, t0 + 1).ok).toBe(false);
  });
});
