import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { draftSaveSchema, parseBody } from "@/lib/validate";

export async function GET(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  const { data: draft } = await supabase
    .from("drafts")
    .select("title, content, updated_at")
    .eq("project_id", projectId)
    .maybeSingle();

  return NextResponse.json({ draft: draft ?? null });
}

export async function PUT(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = await parseBody(request, draftSaveSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, title, content } = parsed.data;

  const { error } = await supabase.from("drafts").upsert(
    {
      project_id: projectId,
      user_id: user.id,
      title: title || null,
      content,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id" }
  );

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
