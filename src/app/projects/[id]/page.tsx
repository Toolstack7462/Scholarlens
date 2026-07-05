import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { Workspace } from "@/components/workspace";
import type { ChatMsg } from "@/lib/types";

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const { id } = await params;

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, research_question, created_at")
    .eq("id", id)
    .single();
  if (!project) notFound();

  const { data: documents } = await supabase
    .from("documents")
    .select("id, filename, status, error_message, page_count, chunk_count, created_at")
    .eq("project_id", id)
    .order("created_at", { ascending: false });

  const { data: conversations } = await supabase
    .from("conversations")
    .select("id, mode")
    .eq("project_id", id);

  const initialMessages: { docs: ChatMsg[]; general: ChatMsg[] } = {
    docs: [],
    general: [],
  };

  for (const conversation of conversations ?? []) {
    const { data: messages } = await supabase
      .from("messages")
      .select("id, role, content, citations, support")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: true })
      .limit(100);
    const mode = conversation.mode as "docs" | "general";
    initialMessages[mode] = (messages ?? []) as ChatMsg[];
  }

  const { data: draft } = await supabase
    .from("drafts")
    .select("title, content")
    .eq("project_id", id)
    .maybeSingle();

  return (
    <Workspace
      project={project}
      initialDocuments={documents ?? []}
      initialMessages={initialMessages}
      initialDraft={{ title: draft?.title ?? "", content: draft?.content ?? "" }}
    />
  );
}
