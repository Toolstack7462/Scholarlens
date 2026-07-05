import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ingestDocument, sniffKind, KIND_META } from "@/lib/ingest";
import { getEffectivePlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { recordUsage } from "@/lib/usage";
import { logAudit } from "@/lib/audit";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`documents:${user.id}`, 6, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const projectId = String(form?.get("projectId") ?? "");

  if (!(file instanceof File) || !projectId) {
    return NextResponse.json({ error: "file and projectId are required" }, { status: 400 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const limits = PLAN_LIMITS[plan];

  if (file.size > limits.uploadMb * 1024 * 1024) {
    return NextResponse.json(
      { error: `File is larger than the ${limits.uploadMb} MB limit of the ${plan} plan` },
      { status: 400 }
    );
  }

  if (!isUnlimited(limits.documentsPerProject)) {
    const { count } = await supabase
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId);
    if ((count ?? 0) >= limits.documentsPerProject) {
      return NextResponse.json(
        {
          error: `This project has reached the ${limits.documentsPerProject}-document limit of the ${plan} plan.`,
        },
        { status: 403 }
      );
    }
  }

  const buffer = await file.arrayBuffer();
  const kind = sniffKind(buffer, file.name);
  if (!kind) {
    return NextResponse.json(
      { error: "Only PDF and DOCX files are supported (and content must match the extension)" },
      { status: 400 }
    );
  }
  const meta = KIND_META[kind];

  const { data: doc, error: docError } = await supabase
    .from("documents")
    .insert({
      project_id: projectId,
      user_id: user.id,
      filename: file.name.slice(0, 300),
      status: "processing",
    })
    .select()
    .single();
  if (docError || !doc) {
    return NextResponse.json({ error: docError?.message ?? "Insert failed" }, { status: 500 });
  }

  try {
    // Keep the original file (private bucket, per-user path).
    const storagePath = `${user.id}/${projectId}/${doc.id}${meta.ext}`;
    const { error: uploadError } = await supabase.storage
      .from("papers")
      .upload(storagePath, buffer, { contentType: meta.contentType });
    if (!uploadError) {
      await supabase.from("documents").update({ storage_path: storagePath }).eq("id", doc.id);
    }

    await ingestDocument(supabase, {
      docId: doc.id,
      projectId,
      userId: user.id,
      buffer,
      kind,
    });

    const { data: ready } = await supabase
      .from("documents")
      .select()
      .eq("id", doc.id)
      .single();

    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "document",
    });
    await logAudit(supabase, {
      userId: user.id,
      actorEmail: user.email,
      orgId: project.org_id,
      projectId,
      action: "document.upload",
      details: { filename: file.name, pages: ready?.page_count, chunks: ready?.chunk_count },
    });

    return NextResponse.json({ document: ready });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Processing failed";
    await supabase
      .from("documents")
      .update({ status: "error", error_message: message })
      .eq("id", doc.id);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
