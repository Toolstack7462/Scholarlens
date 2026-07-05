import type { SupabaseClient } from "@supabase/supabase-js";

export type PlanId = "free" | "pro" | "enterprise";

export type PlanLimits = {
  projects: number;
  documentsPerProject: number;
  chatPerMonth: number;
  toolsPerMonth: number;
  uploadMb: number;
  manuscripts: number; // Manuscript Studio is the premium module
};

const UNLIMITED = Number.POSITIVE_INFINITY;

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: {
    projects: 3,
    documentsPerProject: 10,
    chatPerMonth: 100,
    toolsPerMonth: 30,
    uploadMb: 20,
    manuscripts: 1,
  },
  pro: {
    projects: 25,
    documentsPerProject: 100,
    chatPerMonth: 2000,
    toolsPerMonth: 500,
    uploadMb: 50,
    manuscripts: 10,
  },
  enterprise: {
    projects: UNLIMITED,
    documentsPerProject: UNLIMITED,
    chatPerMonth: UNLIMITED,
    toolsPerMonth: UNLIMITED,
    uploadMb: 100,
    manuscripts: UNLIMITED,
  },
};

export function isUnlimited(limit: number): boolean {
  return !Number.isFinite(limit);
}

export function normalizePlan(plan: unknown): PlanId {
  return plan === "pro" || plan === "enterprise" ? plan : "free";
}

export async function getUserPlan(
  supabase: SupabaseClient,
  userId: string
): Promise<PlanId> {
  const { data } = await supabase
    .from("subscriptions")
    .select("plan")
    .eq("user_id", userId)
    .maybeSingle();
  return normalizePlan(data?.plan);
}

// Org projects run on the org's plan; personal projects on the user's.
export async function getEffectivePlan(
  supabase: SupabaseClient,
  userId: string,
  orgId: string | null
): Promise<PlanId> {
  if (orgId) {
    const { data } = await supabase
      .from("organizations")
      .select("plan")
      .eq("id", orgId)
      .maybeSingle();
    if (data?.plan) return normalizePlan(data.plan);
  }
  return getUserPlan(supabase, userId);
}
