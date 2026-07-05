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

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, org_id")
    .eq("id", id)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  // Remove stored PDFs first (DB rows cascade on project delete).
  const { data: docs } = await supabase
    .from("documents")
    .select("storage_path")
    .eq("project_id", id);

  const paths = (docs ?? [])
    .map((d) => d.storage_path)
    .filter((p): p is string => Boolean(p));

  // RLS: only the project owner or an org admin can delete. Delete the row
  // first; remove stored files only after the permission check passed.
  const { error, count } = await supabase
    .from("projects")
    .delete({ count: "exact" })
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!count) {
    return NextResponse.json(
      { error: "You lack permission to delete this project" },
      { status: 403 }
    );
  }

  if (paths.length > 0) {
    await supabase.storage.from("papers").remove(paths);
  }

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    orgId: project.org_id,
    projectId: id,
    action: "project.delete",
    details: { title: project.title },
  });

  return NextResponse.json({ ok: true });
}
