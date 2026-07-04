import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete, type ChatMessage } from "@/lib/nvidia";
import { groundedChatSystem, generalChatSystem } from "@/lib/prompts";
import { retrieveSources, extractSupport, citedSources, type Source } from "@/lib/rag";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const projectId = String(body?.projectId ?? "");
  const mode = body?.mode === "general" ? "general" : "docs";
  const message = (body?.message ?? "").trim().slice(0, 8000);

  if (!projectId || !message) {
    return NextResponse.json({ error: "projectId and message are required" }, { status: 400 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  // One conversation per project per mode.
  let { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("project_id", projectId)
    .eq("mode", mode)
    .maybeSingle();
  if (!conversation) {
    const { data: created, error } = await supabase
      .from("conversations")
      .insert({ project_id: projectId, user_id: user.id, mode })
      .select("id")
      .single();
    if (error || !created) {
      return NextResponse.json({ error: error?.message ?? "Conversation failed" }, { status: 500 });
    }
    conversation = created;
  }

  const { data: historyRows } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(12);
  const history: ChatMessage[] = (historyRows ?? [])
    .reverse()
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  await supabase.from("messages").insert({
    conversation_id: conversation.id,
    user_id: user.id,
    role: "user",
    content: message,
  });

  try {
    let content: string;
    let support: string | null = null;
    let citations: Source[] = [];

    if (mode === "docs") {
      const { count } = await supabase
        .from("documents")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId)
        .eq("status", "ready");

      if (!count) {
        content =
          "Your project library is empty, so there is nothing to cite yet. Upload the PDFs you are working with (left panel) and I will answer from them with page-level citations. For general questions without citations, switch to **General Chat**.";
        support = "none";
      } else {
        const { sources, context } = await retrieveSources(supabase, projectId, message, 8);
        const answer = await chatComplete(
          [
            { role: "system", content: groundedChatSystem(context) },
            ...history,
            { role: "user", content: message },
          ],
          { temperature: 0.2 }
        );
        const parsed = extractSupport(answer);
        content = parsed.content;
        support = parsed.support;
        citations = parsed.support === "none" ? [] : citedSources(content, sources);
      }
    } else {
      content = await chatComplete(
        [
          { role: "system", content: generalChatSystem() },
          ...history,
          { role: "user", content: message },
        ],
        { temperature: 0.4 }
      );
    }

    const citationsJson = citations.map(({ ref, documentId, filename, pageFrom, pageTo }) => ({
      ref,
      documentId,
      filename,
      pageFrom,
      pageTo,
    }));

    const { data: saved } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        user_id: user.id,
        role: "assistant",
        content,
        citations: citationsJson,
        support,
      })
      .select("id")
      .single();

    return NextResponse.json({
      conversationId: conversation.id,
      message: { id: saved?.id, content, citations: citationsJson, support },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Chat failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
