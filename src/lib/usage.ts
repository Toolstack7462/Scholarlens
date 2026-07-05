import type { SupabaseClient } from "@supabase/supabase-js";
import { PLAN_LIMITS, isUnlimited, type PlanId } from "@/lib/plans";

export type UsageKind = "chat" | "tool" | "document";

export function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export async function monthlyUsage(
  supabase: SupabaseClient,
  userId: string,
  kind: UsageKind
): Promise<number> {
  const { count } = await supabase
    .from("usage_events")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", kind)
    .gte("created_at", monthStartIso());
  return count ?? 0;
}

export async function recordUsage(
  supabase: SupabaseClient,
  event: {
    userId: string;
    orgId?: string | null;
    projectId?: string | null;
    kind: UsageKind;
  }
): Promise<void> {
  // Metering must never break the product path — log and continue on failure.
  const { error } = await supabase.from("usage_events").insert({
    user_id: event.userId,
    org_id: event.orgId ?? null,
    project_id: event.projectId ?? null,
    kind: event.kind,
  });
  if (error) console.error("usage_events insert failed:", error.message);
}

// Returns null when within quota, otherwise a user-facing error string.
export async function checkMonthlyQuota(
  supabase: SupabaseClient,
  userId: string,
  plan: PlanId,
  kind: "chat" | "tool"
): Promise<string | null> {
  const limit =
    kind === "chat" ? PLAN_LIMITS[plan].chatPerMonth : PLAN_LIMITS[plan].toolsPerMonth;
  if (isUnlimited(limit)) return null;

  const used = await monthlyUsage(supabase, userId, kind);
  if (used < limit) return null;

  const noun = kind === "chat" ? "chat messages" : "tool runs";
  return `Monthly limit reached: your ${plan} plan includes ${limit} ${noun} per month. Upgrade to continue, or wait until next month.`;
}
