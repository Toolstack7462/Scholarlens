import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: doc } = await supabase
    .from("documents")
    .select("id, filename, storage_path, project_id, projects(org_id)")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  // RLS: uploader or a project manager (owner/org admin) may delete.
  // Delete the row FIRST — only remove the stored file once the permission
  // check has actually passed.
  const { error, count } = await supabase
    .from("documents")
    .delete({ count: "exact" })
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!count) {
    return NextResponse.json(
      { error: "You lack permission to delete this document" },
      { status: 403 }
    );
  }

  if (doc.storage_path) {
    // Best-effort: storage paths live under the uploader's folder, so an org
    // admin deleting someone else's document cannot remove the file itself.
    await supabase.storage.from("papers").remove([doc.storage_path]);
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: (doc.projects as unknown as { org_id: string | null } | null)?.org_id ?? null,
    projectId: doc.project_id,
    action: "document.delete",
    details: { filename: doc.filename },
  });

  return NextResponse.json({ ok: true });
}
