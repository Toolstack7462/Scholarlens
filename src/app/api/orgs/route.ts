import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { createOrgSchema, parseBody } from "@/lib/validate";
import { logAudit } from "@/lib/audit";

// My organizations + pending invites addressed to my email.
export async function GET() {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: memberships } = await supabase
    .from("organization_members")
    .select("role, organizations(id, name, plan, created_at)")
    .eq("user_id", user.id);

  const orgs = (memberships ?? [])
    .map((m) => {
      const org = m.organizations as unknown as {
        id: string;
        name: string;
        plan: string;
        created_at: string;
      } | null;
      return org ? { ...org, role: m.role as string } : null;
    })
    .filter(Boolean);

  // Invites are stored lowercased; exact match avoids ilike's wildcard
  // semantics (an email containing "_" would otherwise match any character).
  const { data: invites } = await supabase
    .from("org_invites")
    .select("id, org_id, email, role, created_at, organizations(name)")
    .is("accepted_at", null)
    .eq("email", (user.email ?? "").toLowerCase());

  const pendingInvites = (invites ?? []).map((i) => ({
    id: i.id,
    role: i.role,
    orgName:
      (i.organizations as unknown as { name: string } | null)?.name ?? "Organization",
    createdAt: i.created_at,
  }));

  return NextResponse.json({ orgs, pendingInvites });
}

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = await parseBody(request, createOrgSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  const { data: orgId, error: rpcError } = await supabase.rpc("create_organization", {
    p_name: data.name,
  });
  if (rpcError) return NextResponse.json({ error: rpcError.message }, { status: 500 });

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: orgId as string,
    action: "org.create",
    details: { name: data.name },
  });

  return NextResponse.json({ orgId });
}
