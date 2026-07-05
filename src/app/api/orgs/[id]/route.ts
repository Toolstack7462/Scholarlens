import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";

// Org detail: members, pending invites, and (for admins) the audit trail.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, plan, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

  const { data: members } = await supabase
    .from("organization_members")
    .select("user_id, role, email, created_at")
    .eq("org_id", id)
    .order("created_at", { ascending: true });

  const myRole =
    (members ?? []).find((m) => m.user_id === user.id)?.role ?? "member";
  const isAdmin = myRole === "owner" || myRole === "admin";

  let invites: unknown[] = [];
  let audit: unknown[] = [];

  if (isAdmin) {
    const { data: inviteRows } = await supabase
      .from("org_invites")
      .select("id, email, role, created_at")
      .eq("org_id", id)
      .is("accepted_at", null)
      .order("created_at", { ascending: false });
    invites = inviteRows ?? [];

    const { data: auditRows } = await supabase
      .from("audit_log")
      .select("id, actor_email, action, details, created_at")
      .eq("org_id", id)
      .order("created_at", { ascending: false })
      .limit(50);
    audit = auditRows ?? [];
  }

  return NextResponse.json({ org, members: members ?? [], myRole, invites, audit });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: org } = await supabase
    .from("organizations")
    .select("id, name")
    .eq("id", id)
    .maybeSingle();
  if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

  // RLS restricts delete to the owner.
  const { error } = await supabase.from("organizations").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    action: "org.delete",
    details: { name: org.name, orgId: id },
  });

  return NextResponse.json({ ok: true });
}
