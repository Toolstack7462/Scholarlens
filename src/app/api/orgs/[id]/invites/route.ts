import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { inviteSchema, parseBody } from "@/lib/validate";
import { logAudit } from "@/lib/audit";
import { z } from "zod";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const parsed = await parseBody(request, inviteSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  const email = data.email.toLowerCase();
  if (email === user.email?.toLowerCase()) {
    return NextResponse.json({ error: "You are already a member" }, { status: 400 });
  }

  const { data: invite, error: insertError } = await supabase
    .from("org_invites")
    .insert({ org_id: id, email, role: data.role, invited_by: user.id })
    .select("id, email, role, created_at")
    .single();

  if (insertError) {
    const msg = insertError.message.includes("duplicate")
      ? "An invite for this email already exists"
      : insertError.message.includes("row-level security")
        ? "Only organization admins can send invites"
        : insertError.message;
    return NextResponse.json({ error: msg }, { status: 403 });
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: id,
    action: "org.invite.create",
    details: { email, role: data.role },
  });

  return NextResponse.json({ invite });
}

const revokeSchema = z.object({ inviteId: z.uuid() });

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const parsed = await parseBody(request, revokeSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  const { data: removed, error: deleteError } = await supabase
    .from("org_invites")
    .delete()
    .eq("id", data.inviteId)
    .eq("org_id", id)
    .select("email")
    .maybeSingle();

  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });
  if (!removed) {
    return NextResponse.json({ error: "Invite not found or not permitted" }, { status: 403 });
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: id,
    action: "org.invite.revoke",
    details: { email: removed.email },
  });

  return NextResponse.json({ ok: true });
}
