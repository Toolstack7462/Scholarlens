import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ingestDocument, type FileKind } from "@/lib/ingest";
import { logAudit } from "@/lib/audit";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;

// Re-run extraction/chunking/embedding from the stored original file.
// Rescues documents stuck in "error" (e.g. a transient embedding failure).
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`reprocess:${user.id}`, 4, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const { id } = await params;

  const { data: doc } = await supabase
    .from("documents")
    .select("id, project_id, filename, status, storage_path")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  if (!doc.storage_path) {
    return NextResponse.json(
      { error: "No stored file for this document — delete it and upload again." },
      { status: 422 }
    );
  }
  if (doc.status === "processing") {
    return NextResponse.json({ error: "Document is already processing" }, { status: 409 });
  }

  const kind: FileKind = doc.storage_path.toLowerCase().endsWith(".docx") ? "docx" : "pdf";

  await supabase
    .from("documents")
    .update({ status: "processing", error_message: null })
    .eq("id", id);

  try {
    const { data: blob, error: downloadError } = await supabase.storage
      .from("papers")
      .download(doc.storage_path);
    if (downloadError || !blob) {
      throw new Error(`Could not read the stored file: ${downloadError?.message ?? "not found"}`);
    }

    await ingestDocument(supabase, {
      docId: doc.id,
      projectId: doc.project_id,
      userId: user.id,
      buffer: await blob.arrayBuffer(),
      kind,
    });

    const { data: ready } = await supabase.from("documents").select().eq("id", id).single();

    await logAudit(supabase, {
      userId: user.id,
      actorEmail: user.email,
      projectId: doc.project_id,
      action: "document.reprocess",
      details: { filename: doc.filename },
    });

    return NextResponse.json({ document: ready });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Reprocessing failed";
    await supabase
      .from("documents")
      .update({ status: "error", error_message: message })
      .eq("id", id);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
