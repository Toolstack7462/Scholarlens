import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { manuscriptPatchSchema, parseBody } from "@/lib/validate";
import { logAudit } from "@/lib/audit";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!manuscript) return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });

  const { data: sections } = await supabase
    .from("manuscript_sections")
    .select("id, key, title, position, content, evidence, updated_at")
    .eq("manuscript_id", id)
    .order("position", { ascending: true });

  return NextResponse.json({ manuscript, sections: sections ?? [] });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const parsed = await parseBody(request, manuscriptPatchSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const data = parsed.data;

  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("id, project_id")
    .eq("id", id)
    .maybeSingle();
  if (!manuscript) return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });

  // Section content edit (Step 9 of the workflow). Manual edits invalidate
  // the claims audit, so the evidence is marked stale until regenerated.
  if (data.sectionKey !== undefined && data.sectionContent !== undefined) {
    const { data: section } = await supabase
      .from("manuscript_sections")
      .select("evidence")
      .eq("manuscript_id", id)
      .eq("key", data.sectionKey)
      .maybeSingle();

    const evidence = section?.evidence
      ? { ...(section.evidence as Record<string, unknown>), stale: true }
      : null;

    const { error } = await supabase
      .from("manuscript_sections")
      .update({
        content: data.sectionContent,
        evidence,
        updated_at: new Date().toISOString(),
      })
      .eq("manuscript_id", id)
      .eq("key", data.sectionKey);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (data.title !== undefined) patch.title = data.title || null;
  if (data.journalName !== undefined) patch.journal_name = data.journalName || null;
  if (data.thesisDocumentId !== undefined) patch.thesis_document_id = data.thesisDocumentId;
  if (data.outline !== undefined) patch.outline = data.outline;

  const { data: updated, error } = await supabase
    .from("manuscripts")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ manuscript: updated });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("id, project_id, title")
    .eq("id", id)
    .maybeSingle();
  if (!manuscript) return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });

  const { error } = await supabase.from("manuscripts").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    projectId: manuscript.project_id,
    action: "manuscript.delete",
    details: { title: manuscript.title },
  });

  return NextResponse.json({ ok: true });
}
