import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete, embedTexts } from "@/lib/nvidia";
import { claimCheckSystem } from "@/lib/prompts";
import { extractJson } from "@/lib/json";
import { claimSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

type Stance = "supports" | "contradicts" | "mixed" | "not_addressed";
const STANCES: Stance[] = ["supports", "contradicts", "mixed", "not_addressed"];

type ModelVerdict = {
  doc?: string;
  stance?: string;
  confidence?: string;
  quote?: string;
  page?: number;
  reason?: string;
};

const CONFIDENCES = ["high", "medium", "low"] as const;

type MatchRow = {
  document_id: string;
  filename: string;
  page_from: number;
  content: string;
};

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`claim:${user.id}`, 10, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const parsed = await parseBody(request, claimSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, claim } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "tool");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  const { data: docs } = await supabase
    .from("documents")
    .select("id, filename")
    .eq("project_id", projectId)
    .eq("status", "ready");

  if (!docs || docs.length === 0) {
    return NextResponse.json(
      { error: "Upload at least one PDF first — claims are verified against your library." },
      { status: 422 }
    );
  }

  try {
    // Broad retrieval, then group hits by document.
    const [claimEmbedding] = await embedTexts([claim], "query");
    const { data: matches, error: matchError } = await supabase.rpc("match_chunks", {
      p_project_id: projectId,
      p_query_embedding: claimEmbedding,
      p_match_count: 24,
    });
    if (matchError) throw new Error(`Vector search failed: ${matchError.message}`);

    const byDoc = new Map<string, MatchRow[]>();
    for (const row of (matches ?? []) as MatchRow[]) {
      const list = byDoc.get(row.document_id) ?? [];
      if (list.length < 4) list.push(row); // cap excerpts per document
      byDoc.set(row.document_id, list);
    }

    // Label retrieved documents D1..Dn for the model.
    const labelled = docs
      .filter((d) => byDoc.has(d.id))
      .map((d, i) => ({ ref: `D${i + 1}`, id: d.id, filename: d.filename }));

    const context = labelled
      .map((d) => {
        const excerpts = (byDoc.get(d.id) ?? [])
          .map((m) => `(p. ${m.page_from}) ${m.content}`)
          .join("\n---\n");
        return `[${d.ref}] ${d.filename}\n${excerpts}`;
      })
      .join("\n\n==========\n\n");

    const answer = await chatComplete(
      [
        { role: "system", content: claimCheckSystem(context) },
        { role: "user", content: `CLAIM: ${claim}` },
      ],
      { temperature: 0.1, maxTokens: 2500 }
    );

    const verdicts = extractJson<ModelVerdict[]>(answer);
    if (!Array.isArray(verdicts)) {
      throw new Error("The model returned an unreadable verdict — please try again.");
    }

    const results = labelled.map((d) => {
      const v = verdicts.find((x) => x.doc === d.ref);
      const stance: Stance =
        v && STANCES.includes(v.stance as Stance) ? (v.stance as Stance) : "not_addressed";
      const confidence = CONFIDENCES.includes(v?.confidence as (typeof CONFIDENCES)[number])
        ? (v?.confidence as (typeof CONFIDENCES)[number])
        : "low";
      return {
        documentId: d.id,
        filename: d.filename,
        stance,
        confidence: stance === "not_addressed" ? null : confidence,
        quote: stance === "not_addressed" ? "" : (v?.quote ?? "").slice(0, 600),
        page: stance === "not_addressed" ? null : (v?.page ?? null),
        reason: (v?.reason ?? "").slice(0, 400),
      };
    });

    // Documents with no relevant excerpts at all.
    for (const d of docs) {
      if (!labelled.some((l) => l.id === d.id)) {
        results.push({
          documentId: d.id,
          filename: d.filename,
          stance: "not_addressed",
          confidence: null,
          quote: "",
          page: null,
          reason: "No passages related to this claim were found in this document.",
        });
      }
    }

    const meter = {
      supports: results.filter((r) => r.stance === "supports").length,
      contradicts: results.filter((r) => r.stance === "contradicts").length,
      mixed: results.filter((r) => r.stance === "mixed").length,
      not_addressed: results.filter((r) => r.stance === "not_addressed").length,
      total: results.length,
    };

    await supabase.from("tool_runs").insert({
      project_id: projectId,
      user_id: user.id,
      tool: "claim_check",
      input: claim,
      output: JSON.stringify({ meter, results }),
      sources: null,
    });
    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "tool",
    });

    return NextResponse.json({ claim, meter, results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claim check failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
