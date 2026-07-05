import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { memberActionSchema, parseBody } from "@/lib/validate";
import { logAudit } from "@/lib/audit";

// Change a member's role (admin <-> member). Owner rows are immutable via RLS.
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const parsed = await parseBody(request, memberActionSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;
  if (!data.role) return NextResponse.json({ error: "role is required" }, { status: 400 });

  const { data: updated, error: updateError } = await supabase
    .from("organization_members")
    .update({ role: data.role })
    .eq("org_id", id)
    .eq("user_id", data.userId)
    .select("user_id, role, email")
    .maybeSingle();

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
  if (!updated) {
    return NextResponse.json(
      { error: "Member not found, or you lack permission (owner roles cannot be changed)" },
      { status: 403 }
    );
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: id,
    action: "org.member.role_change",
    details: { member: updated.email ?? updated.user_id, role: data.role },
  });

  return NextResponse.json({ member: updated });
}

// Remove a member (admins) or leave the org (self). Owners cannot be removed.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const parsed = await parseBody(request, memberActionSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  const { data: removed, error: deleteError } = await supabase
    .from("organization_members")
    .delete()
    .eq("org_id", id)
    .eq("user_id", data.userId)
    .select("user_id, email")
    .maybeSingle();

  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });
  if (!removed) {
    return NextResponse.json(
      { error: "Member not found, or you lack permission (owners cannot be removed)" },
      { status: 403 }
    );
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: id,
    action: "org.member.remove",
    details: { member: removed.email ?? removed.user_id, self: data.userId === user.id },
  });

  return NextResponse.json({ ok: true });
}
