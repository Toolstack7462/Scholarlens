import { describe, expect, it } from "vitest";
import { PLAN_LIMITS, isUnlimited, normalizePlan } from "@/lib/plans";
import { monthStartIso } from "@/lib/usage";

describe("plans", () => {
  it("normalizes unknown plans to free", () => {
    expect(normalizePlan("pro")).toBe("pro");
    expect(normalizePlan("enterprise")).toBe("enterprise");
    expect(normalizePlan("gold")).toBe("free");
    expect(normalizePlan(null)).toBe("free");
    expect(normalizePlan(undefined)).toBe("free");
  });

  it("marks enterprise counts as unlimited but caps upload size", () => {
    expect(isUnlimited(PLAN_LIMITS.enterprise.projects)).toBe(true);
    expect(isUnlimited(PLAN_LIMITS.enterprise.chatPerMonth)).toBe(true);
    expect(isUnlimited(PLAN_LIMITS.enterprise.uploadMb)).toBe(false);
  });

  it("keeps free limits finite and below pro", () => {
    expect(PLAN_LIMITS.free.projects).toBeLessThan(PLAN_LIMITS.pro.projects);
    expect(PLAN_LIMITS.free.chatPerMonth).toBeLessThan(PLAN_LIMITS.pro.chatPerMonth);
    expect(isUnlimited(PLAN_LIMITS.free.projects)).toBe(false);
  });
});

describe("monthStartIso", () => {
  it("returns the UTC start of the month", () => {
    const iso = monthStartIso(new Date(Date.UTC(2026, 6, 15, 13, 45)));
    expect(iso).toBe("2026-07-01T00:00:00.000Z");
  });
});
