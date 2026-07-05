import type { SupabaseClient } from "@supabase/supabase-js";
import { extractPdfPages } from "@/lib/pdf";
import { extractDocxPages } from "@/lib/docx";
import { chunkPages } from "@/lib/chunk";
import { embedTexts } from "@/lib/nvidia";

export type FileKind = "pdf" | "docx";

export function sniffKind(buffer: ArrayBuffer, filename: string): FileKind | null {
  const head = new Uint8Array(buffer.slice(0, 5));
  const isPdf =
    head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d; // %PDF-
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04; // PK..

  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf") && isPdf) return "pdf";
  if (lower.endsWith(".docx") && isZip) return "docx";
  return null;
}

export const KIND_META: Record<FileKind, { ext: string; contentType: string }> = {
  pdf: { ext: ".pdf", contentType: "application/pdf" },
  docx: {
    ext: ".docx",
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
};

// Shared extraction -> chunk -> embed -> store pipeline. Replaces any existing
// chunks for the document (safe for reprocessing) and marks it ready.
// Throws on failure; callers set the document's error state.
export async function ingestDocument(
  supabase: SupabaseClient,
  params: {
    docId: string;
    projectId: string;
    userId: string;
    buffer: ArrayBuffer;
    kind: FileKind;
  }
): Promise<{ pageCount: number; chunkCount: number }> {
  const { docId, projectId, userId, buffer, kind } = params;

  const pages = kind === "pdf" ? await extractPdfPages(buffer) : await extractDocxPages(buffer);
  const chunks = chunkPages(pages);

  if (chunks.length === 0) {
    throw new Error(
      kind === "pdf"
        ? "No extractable text found. This looks like a scanned/image-only PDF, which is not yet supported."
        : "No extractable text found in this DOCX file."
    );
  }

  const embeddings = await embedTexts(
    chunks.map((c) => c.content),
    "passage"
  );

  // Idempotent: clear any chunks from a previous (partial) run first.
  await supabase.from("chunks").delete().eq("document_id", docId);

  const rows = chunks.map((c, i) => ({
    document_id: docId,
    project_id: projectId,
    user_id: userId,
    chunk_index: c.index,
    page_from: c.pageFrom,
    page_to: c.pageTo,
    content: c.content,
    embedding: embeddings[i],
  }));

  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase.from("chunks").insert(rows.slice(i, i + 100));
    if (error) throw new Error(`Storing chunks failed: ${error.message}`);
  }

  const { error: updateError } = await supabase
    .from("documents")
    .update({
      status: "ready",
      error_message: null,
      page_count: pages.length,
      chunk_count: rows.length,
    })
    .eq("id", docId);
  if (updateError) throw new Error(`Finalizing document failed: ${updateError.message}`);

  return { pageCount: pages.length, chunkCount: rows.length };
}
