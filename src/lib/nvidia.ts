// Server-side client for NVIDIA's OpenAI-compatible API (build.nvidia.com).
// Uses plain fetch so NVIDIA-specific body fields (input_type, truncate) are explicit.

const BASE = process.env.NVIDIA_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
export const REASONING_MODEL =
  process.env.NVIDIA_REASONING_MODEL ??
  process.env.NVIDIA_CHAT_MODEL ??
  "nvidia/llama-3.1-nemotron-ultra-253b-v1";
const EMBED_MODEL =
  process.env.NVIDIA_EMBEDDING_MODEL ??
  process.env.NVIDIA_EMBED_MODEL ??
  "nvidia/nv-embedqa-e5-v5";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function authHeaders() {
  // NVIDIA_NIM_API_KEY is the preferred name; NVIDIA_API_KEY kept for back-compat.
  const key = process.env.NVIDIA_NIM_API_KEY ?? process.env.NVIDIA_API_KEY;
  if (!key) throw new Error("NVIDIA_NIM_API_KEY / NVIDIA_API_KEY is not set");
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  };
}

// Model-explicit variant used by the model router (src/lib/model-router.ts).
export async function chatCompleteWith(
  model: string,
  messages: ChatMessage[],
  opts?: { temperature?: number; maxTokens?: number }
): Promise<string> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      model,
      messages,
      temperature: opts?.temperature ?? 0.25,
      top_p: 0.9,
      max_tokens: opts?.maxTokens ?? 2048,
      stream: false,
    }),
  });

  if (!res.ok) {
    const body = (await res.text()).slice(0, 500);
    throw new Error(`NVIDIA chat failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  const content: string = data.choices?.[0]?.message?.content ?? "";
  // Nemotron reasoning models can emit <think> blocks; never show them.
  return content.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

// Default chat entrypoint — uses the strongest (reasoning) model.
export async function chatComplete(
  messages: ChatMessage[],
  opts?: { temperature?: number; maxTokens?: number }
): Promise<string> {
  return chatCompleteWith(REASONING_MODEL, messages, opts);
}

// nv-embedqa-e5-v5 accepts ~512 tokens per input; chunks are sized to fit.
export async function embedTexts(
  texts: string[],
  inputType: "query" | "passage"
): Promise<number[][]> {
  const out: number[][] = [];
  const BATCH = 32;

  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH).map((t) => t.slice(0, 6000));
    const res = await fetch(`${BASE}/embeddings`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        model: EMBED_MODEL,
        input: batch,
        input_type: inputType,
        encoding_format: "float",
        truncate: "END",
      }),
    });

    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      throw new Error(`NVIDIA embeddings failed (${res.status}): ${body}`);
    }

    const data = await res.json();
    const vectors = (data.data as { index: number; embedding: number[] }[])
      .sort((a, b) => a.index - b.index)
      .map((d) => d.embedding);
    out.push(...vectors);
  }

  return out;
}
