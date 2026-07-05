// Model router: picks the right NVIDIA model per task class and degrades
// gracefully when a model fails. API keys never leave the server.
//
//   reason() — Nemotron Ultra-class model: thesis analysis, manuscript planning,
//              compliance reasoning, discussion drafting, final synthesis.
//   fast()   — smaller model: titles, keywords, classification, checklists.
//   rerank() — NVIDIA reranker over retrieved passages before each section draft.
//   Embeddings stay in src/lib/nvidia.ts (embedTexts).

import { chatCompleteWith, REASONING_MODEL, type ChatMessage } from "@/lib/nvidia";

export const FAST_MODEL =
  process.env.NVIDIA_FAST_MODEL ?? "nvidia/llama-3.3-nemotron-super-49b-v1";

const RERANK_MODEL =
  process.env.NVIDIA_RERANK_MODEL ?? "nvidia/llama-3.2-nv-rerankqa-1b-v2";
const RERANK_URL =
  process.env.NVIDIA_RERANK_URL ??
  "https://ai.api.nvidia.com/v1/retrieval/nvidia/llama-3_2-nv-rerankqa-1b-v2/reranking";

type ChatOpts = { temperature?: number; maxTokens?: number };

// Strong model with fast-model fallback: a degraded answer beats a dead feature.
export async function reason(messages: ChatMessage[], opts?: ChatOpts): Promise<string> {
  try {
    return await chatCompleteWith(REASONING_MODEL, messages, opts);
  } catch (err) {
    console.error(`reasoning model failed, falling back to ${FAST_MODEL}:`, err);
    return chatCompleteWith(FAST_MODEL, messages, opts);
  }
}

// Fast model with reasoning-model fallback.
export async function fast(messages: ChatMessage[], opts?: ChatOpts): Promise<string> {
  try {
    return await chatCompleteWith(FAST_MODEL, messages, opts);
  } catch (err) {
    console.error(`fast model failed, falling back to ${REASONING_MODEL}:`, err);
    return chatCompleteWith(REASONING_MODEL, messages, opts);
  }
}

// Rerank passages against a query. Returns passage indexes best-first, or null
// on any failure — callers then keep the vector-similarity order.
export async function rerank(query: string, passages: string[]): Promise<number[] | null> {
  if (passages.length < 2) return null;
  const key = process.env.NVIDIA_NIM_API_KEY ?? process.env.NVIDIA_API_KEY;
  if (!key) return null;

  try {
    const res = await fetch(RERANK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: RERANK_MODEL,
        query: { text: query.slice(0, 2000) },
        passages: passages.map((text) => ({ text: text.slice(0, 3000) })),
        truncate: "END",
      }),
    });
    if (!res.ok) {
      console.error(`rerank failed (${res.status}); keeping vector order`);
      return null;
    }
    const data = await res.json();
    const rankings = data.rankings as { index: number; logit: number }[] | undefined;
    if (!Array.isArray(rankings) || rankings.length === 0) return null;
    return rankings.map((r) => r.index);
  } catch (err) {
    console.error("rerank failed; keeping vector order:", err);
    return null;
  }
}
