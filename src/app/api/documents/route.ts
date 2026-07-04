import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { extractPdfPages } from "@/lib/pdf";
import { chunkPages } from "@/lib/chunk";
import { embedTexts } from "@/lib/nvidia";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const projectId = String(form?.get("projectId") ?? "");

  if (!(file instanceof File) || !projectId) {
    return NextResponse.json({ error: "file and projectId are required" }, { status: 400 });
  }
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json({ error: "Only PDF files are supported" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "PDF is larger than 20 MB" }, { status: 400 });
  }

  // Confirm the project belongs to this user (RLS also enforces this).
  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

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
    const buffer = await file.arrayBuffer();

    // Keep the original PDF (private bucket, per-user path).
    const storagePath = `${user.id}/${projectId}/${doc.id}.pdf`;
    const { error: uploadError } = await supabase.storage
      .from("papers")
      .upload(storagePath, buffer, { contentType: "application/pdf" });
    if (!uploadError) {
      await supabase.from("documents").update({ storage_path: storagePath }).eq("id", doc.id);
    }

    const pages = await extractPdfPages(buffer);
    const chunks = chunkPages(pages);

    if (chunks.length === 0) {
      return fail(
        "No extractable text found. This looks like a scanned/image-only PDF, which the MVP does not support."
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

    return NextResponse.json({ document: ready });
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Processing failed", 500);
  }
}
