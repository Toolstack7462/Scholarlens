import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: orgId, error } = await supabase.rpc("accept_invite", {
    p_invite: id,
  });
  if (error) {
    return NextResponse.json(
      { error: "Invite not found or not addressed to this account" },
      { status: 403 }
    );
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: orgId as string,
    action: "org.invite.accept",
  });

  return NextResponse.json({ orgId });
}
