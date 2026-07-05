import type { SupabaseClient } from "@supabase/supabase-js";

export type AuditAction =
  | "project.create"
  | "project.delete"
  | "document.upload"
  | "document.reprocess"
  | "document.delete"
  | "project.update"
  | "export.docx"
  | "org.create"
  | "org.delete"
  | "org.invite.create"
  | "org.invite.revoke"
  | "org.invite.accept"
  | "org.member.role_change"
  | "org.member.remove"
  | "manuscript.create"
  | "manuscript.delete"
  | "manuscript.export";

export async function logAudit(
  supabase: SupabaseClient,
  entry: {
    userId: string;
    actorEmail?: string | null;
    orgId?: string | null;
    projectId?: string | null;
    action: AuditAction;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  // Audit writes are best-effort: never fail the user action because of them.
  const { error } = await supabase.from("audit_log").insert({
    user_id: entry.userId,
    actor_email: entry.actorEmail ?? null,
    org_id: entry.orgId ?? null,
    project_id: entry.projectId ?? null,
    action: entry.action,
    details: entry.details ?? null,
  });
  if (error) console.error("audit_log insert failed:", error.message);
}
