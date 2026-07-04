import type { SupabaseClient } from "@supabase/supabase-js";
import { embedTexts } from "@/lib/nvidia";

export type Source = {
  ref: string; // "S1"
  documentId: string;
  filename: string;
  pageFrom: number;
  pageTo: number;
  snippet: string;
  similarity: number;
};

type MatchRow = {
  id: string;
  document_id: string;
  filename: string;
  chunk_index: number;
  page_from: number;
  page_to: number;
  content: string;
  similarity: number;
};

export async function retrieveSources(
  supabase: SupabaseClient,
  projectId: string,
  query: string,
  k = 8
): Promise<{ sources: Source[]; context: string }> {
  const [queryEmbedding] = await embedTexts([query], "query");

  const { data, error } = await supabase.rpc("match_chunks", {
    p_project_id: projectId,
    p_query_embedding: queryEmbedding,
    p_match_count: k,
  });
  if (error) throw new Error(`Vector search failed: ${error.message}`);

  const rows = (data ?? []) as MatchRow[];
  const sources: Source[] = rows.map((row, i) => ({
    ref: `S${i + 1}`,
    documentId: row.document_id,
    filename: row.filename,
    pageFrom: row.page_from,
    pageTo: row.page_to,
    snippet: row.content,
    similarity: row.similarity,
  }));

  const context = sources
    .map(
      (s) =>
        `[${s.ref}] ${s.filename}, p. ${s.pageFrom}${
          s.pageTo !== s.pageFrom ? `–${s.pageTo}` : ""
        }:\n${s.snippet}`
    )
    .join("\n\n---\n\n");

  return { sources, context };
}

// Parse the trailing "SUPPORT: full|partial|none" line the prompts mandate.
export function extractSupport(answer: string): {
  content: string;
  support: "full" | "partial" | "none" | "unknown";
} {
  const match = answer.match(/\n?\s*SUPPORT:\s*(full|partial|none)\s*\.?\s*$/i);
  if (!match) return { content: answer.trim(), support: "unknown" };
  return {
    content: answer.slice(0, match.index).trim(),
    support: match[1].toLowerCase() as "full" | "partial" | "none",
  };
}

// Keep only the sources the model actually cited, so the UI shows real citations.
export function citedSources(content: string, sources: Source[]): Source[] {
  const used = sources.filter((s) => content.includes(`[${s.ref}]`));
  return used.length > 0 ? used : sources.slice(0, 3);
}
