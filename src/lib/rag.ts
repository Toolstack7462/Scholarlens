import type { SupabaseClient } from "@supabase/supabase-js";
import { embedTexts } from "@/lib/nvidia";
import { rerank } from "@/lib/model-router";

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

// Two-stage retrieval: vector search casts a wide net, the NVIDIA reranker
// orders it, and only the top k reach the model. Rerank failure degrades
// silently to vector order.
export async function retrieveSources(
  supabase: SupabaseClient,
  projectId: string,
  query: string,
  k = 8,
  opts?: { documentIds?: string[] }
): Promise<{ sources: Source[]; context: string }> {
  const [queryEmbedding] = await embedTexts([query], "query");

  // When scoped to specific documents, over-fetch harder since the filter
  // is applied after the project-wide vector search.
  const scoped = (opts?.documentIds?.length ?? 0) > 0;
  const fetchCount = scoped ? Math.max(k * 5, 40) : Math.max(k * 2, 16);
  const { data, error } = await supabase.rpc("match_chunks", {
    p_project_id: projectId,
    p_query_embedding: queryEmbedding,
    p_match_count: fetchCount,
  });
  if (error) throw new Error(`Vector search failed: ${error.message}`);

  let rows = (data ?? []) as MatchRow[];
  if (scoped) {
    const allowed = new Set(opts!.documentIds);
    rows = rows.filter((r) => allowed.has(r.document_id));
  }
  if (rows.length > k) {
    const order = await rerank(query, rows.map((r) => r.content));
    if (order) rows = order.map((i) => rows[i]).filter(Boolean);
  }
  rows = rows.slice(0, k);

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
// Tolerates markdown bold and trailing punctuation.
export function extractSupport(answer: string): {
  content: string;
  support: "full" | "partial" | "none" | "unknown";
} {
  const match = answer.match(
    /\n?\s*\*{0,2}SUPPORT:\s*(full|partial|none)\s*\.?\s*\*{0,2}\s*$/i
  );
  if (!match) return { content: answer.trim(), support: "unknown" };
  return {
    content: answer.slice(0, match.index).trim(),
    support: match[1].toLowerCase() as "full" | "partial" | "none",
  };
}

// Keep only the sources the model actually cited. No fallback: showing
// uncited sources as citations would overstate the answer's grounding.
export function citedSources(content: string, sources: Source[]): Source[] {
  return sources.filter((s) => content.includes(`[${s.ref}]`));
}
