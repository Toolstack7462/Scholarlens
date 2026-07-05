import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { extractPdfPages } from "@/lib/pdf";
import { extractDocxPages } from "@/lib/docx";
import { chunkPages } from "@/lib/chunk";
import { embedTexts } from "@/lib/nvidia";
import { getEffectivePlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { recordUsage } from "@/lib/usage";
import { logAudit } from "@/lib/audit";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;

function looksLikePdf(buffer: ArrayBuffer): boolean {
  const head = new Uint8Array(buffer.slice(0, 5));
  // "%PDF-"
  return (
    head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d
  );
}

function looksLikeZip(buffer: ArrayBuffer): boolean {
  const head = new Uint8Array(buffer.slice(0, 4));
  // "PK\x03\x04" — DOCX is a ZIP container
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

const KIND_META = {
  pdf: {
    ext: ".pdf",
    contentType: "application/pdf",
    sniff: looksLikePdf,
    extract: extractPdfPages,
  },
  docx: {
    ext: ".docx",
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sniff: looksLikeZip,
    extract: extractDocxPages,
  },
} as const;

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
  const lower = file.name.toLowerCase();
  const kind = lower.endsWith(".pdf") ? "pdf" : lower.endsWith(".docx") ? "docx" : null;
  if (!kind) {
    return NextResponse.json({ error: "Only PDF and DOCX files are supported" }, { status: 400 });
  }
  const meta = KIND_META[kind];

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
  if (!meta.sniff(buffer)) {
    return NextResponse.json(
      { error: `File content is not a valid ${kind.toUpperCase()}` },
      { status: 400 }
    );
  }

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

  const fail = async (message: string, status = 422) => {
    await supabase
      .from("documents")
      .update({ status: "error", error_message: message })
      .eq("id", doc.id);
    return NextResponse.json({ error: message }, { status });
  };

  try {
    // Keep the original file (private bucket, per-user path).
    const storagePath = `${user.id}/${projectId}/${doc.id}${meta.ext}`;
    const { error: uploadError } = await supabase.storage
      .from("papers")
      .upload(storagePath, buffer, { contentType: meta.contentType });
    if (!uploadError) {
      await supabase.from("documents").update({ storage_path: storagePath }).eq("id", doc.id);
    }

    const pages = await meta.extract(buffer);
    const chunks = chunkPages(pages);

    if (chunks.length === 0) {
      return fail(
        kind === "pdf"
          ? "No extractable text found. This looks like a scanned/image-only PDF, which is not yet supported."
          : "No extractable text found in this DOCX file."
      );
    }

    const embeddings = await embedTexts(
      chunks.map((c) => c.content),
      "passage"
    );

    const rows = chunks.map((c, i) => ({
      document_id: doc.id,
      project_id: projectId,
      user_id: user.id,
      chunk_index: c.index,
      page_from: c.pageFrom,
      page_to: c.pageTo,
      content: c.content,
      embedding: embeddings[i],
    }));

    for (let i = 0; i < rows.length; i += 100) {
      const { error: chunkError } = await supabase.from("chunks").insert(rows.slice(i, i + 100));
      if (chunkError) throw new Error(`Storing chunks failed: ${chunkError.message}`);
    }

    const { data: ready } = await supabase
      .from("documents")
      .update({ status: "ready", page_count: pages.length, chunk_count: rows.length })
      .eq("id", doc.id)
      .select()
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
      details: { filename: file.name, pages: pages.length, chunks: rows.length },
    });

    return NextResponse.json({ document: ready });
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Processing failed", 500);
  }
}
