import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { manuscriptCreateSchema, parseBody } from "@/lib/validate";
import { getUserPlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { logAudit } from "@/lib/audit";

export async function GET(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  const { data: manuscripts } = await supabase
    .from("manuscripts")
    .select("id, title, journal_name, status, created_at, updated_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });

  return NextResponse.json({ manuscripts: manuscripts ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = await parseBody(request, manuscriptCreateSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id, title")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  // Premium-module gate: manuscripts per user by plan.
  const plan = await getUserPlan(supabase, user.id);
  const limit = PLAN_LIMITS[plan].manuscripts;
  if (!isUnlimited(limit)) {
    const { count } = await supabase
      .from("manuscripts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);
    if ((count ?? 0) >= limit) {
      return NextResponse.json(
        { error: `Your ${plan} plan includes ${limit} manuscript${limit === 1 ? "" : "s"}. Upgrade to create more.` },
        { status: 403 }
      );
    }
  }

  const { data: manuscript, error } = await supabase
    .from("manuscripts")
    .insert({ project_id: projectId, user_id: user.id })
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: project.org_id,
    projectId,
    action: "manuscript.create",
  });

  return NextResponse.json({ manuscript });
}
