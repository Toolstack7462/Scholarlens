import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;

  // Remove stored PDFs first (DB rows cascade on project delete).
  const { data: docs } = await supabase
    .from("documents")
    .select("storage_path")
    .eq("project_id", id);

  const paths = (docs ?? [])
    .map((d) => d.storage_path)
    .filter((p): p is string => Boolean(p));
  if (paths.length > 0) {
    await supabase.storage.from("papers").remove(paths);
  }

  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
