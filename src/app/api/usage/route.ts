import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { getUserPlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { monthlyUsage } from "@/lib/usage";

export async function GET() {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const plan = await getUserPlan(supabase, user.id);
  const limits = PLAN_LIMITS[plan];

  const [chat, tool, documents] = await Promise.all([
    monthlyUsage(supabase, user.id, "chat"),
    monthlyUsage(supabase, user.id, "tool"),
    monthlyUsage(supabase, user.id, "document"),
  ]);

  const { count: projectCount } = await supabase
    .from("projects")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);

  const fmt = (n: number) => (isUnlimited(n) ? null : n);

  return NextResponse.json({
    plan,
    month: new Date().toISOString().slice(0, 7),
    usage: {
      chat: { used: chat, limit: fmt(limits.chatPerMonth) },
      tools: { used: tool, limit: fmt(limits.toolsPerMonth) },
      documentsUploaded: { used: documents, limit: null },
      projects: { used: projectCount ?? 0, limit: fmt(limits.projects) },
    },
    limits: {
      documentsPerProject: fmt(limits.documentsPerProject),
      uploadMb: limits.uploadMb,
    },
  });
}
