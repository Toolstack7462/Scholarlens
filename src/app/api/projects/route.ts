import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const title = (body?.title ?? "").trim();
  const researchQuestion = (body?.researchQuestion ?? "").trim();

  if (!title) {
    return NextResponse.json({ error: "Project title is required" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("projects")
    .insert({
      user_id: user.id,
      title: title.slice(0, 200),
      research_question: researchQuestion.slice(0, 1000) || null,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ project: data });
}
