import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { createProjectSchema, parseBody } from "@/lib/validate";
import { getUserPlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { logAudit } from "@/lib/audit";

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = await parseBody(request, createProjectSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  // Plan quota on personally-owned projects.
  const plan = await getUserPlan(supabase, user.id);
  const limit = PLAN_LIMITS[plan].projects;
  if (!isUnlimited(limit)) {
    const { count } = await supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);
    if ((count ?? 0) >= limit) {
      return NextResponse.json(
        { error: `Your ${plan} plan allows ${limit} projects. Upgrade to create more.` },
        { status: 403 }
      );
    }
  }

  // RLS also verifies org membership on insert; check here for a clear error.
  if (data.orgId) {
    const { data: membership } = await supabase
      .from("organization_members")
      .select("org_id")
      .eq("org_id", data.orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!membership) {
      return NextResponse.json(
        { error: "You are not a member of that organization" },
        { status: 403 }
      );
    }
  }

  const { data: project, error: insertError } = await supabase
    .from("projects")
    .insert({
      user_id: user.id,
      title: data.title,
      research_question: data.researchQuestion || null,
      org_id: data.orgId ?? null,
    })
    .select()
    .single();

  if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: data.orgId ?? null,
    projectId: project.id,
    action: "project.create",
    details: { title: data.title },
  });

  return NextResponse.json({ project });
}
