import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete, type ChatMessage } from "@/lib/nvidia";
import { groundedChatSystem, generalChatSystem } from "@/lib/prompts";
import { retrieveSources, extractSupport, citedSources, type Source } from "@/lib/rag";
import { chatSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`chat:${user.id}`, 20, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const parsed = await parseBody(request, chatSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, mode, message, documentIds } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "chat");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  // One conversation per project per mode (shared across org members).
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
    if (error?.code === "23505") {
      // Concurrent request created it first (unique project_id+mode) — reuse it.
      const { data: existing } = await supabase
        .from("conversations")
        .select("id")
        .eq("project_id", projectId)
        .eq("mode", mode)
        .single();
      conversation = existing;
    } else if (!error && created) {
      conversation = created;
    }
    if (!conversation) {
      return NextResponse.json({ error: error?.message ?? "Conversation failed" }, { status: 500 });
    }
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
        const { sources, context } = await retrieveSources(supabase, projectId, message, 8, {
          documentIds,
        });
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

    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "chat",
    });

    return NextResponse.json({
      conversationId: conversation.id,
      message: { id: saved?.id, content, citations: citationsJson, support },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Chat failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// Clear a conversation (its messages cascade).
export async function DELETE(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  const mode = url.searchParams.get("mode") === "general" ? "general" : "docs";
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  const { error, count } = await supabase
    .from("conversations")
    .delete({ count: "exact" })
    .eq("project_id", projectId)
    .eq("mode", mode);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!count) {
    return NextResponse.json(
      { error: "Nothing to clear, or you lack permission (org chats are cleared by their creator or an admin)" },
      { status: 403 }
    );
  }

  return NextResponse.json({ ok: true });
}
