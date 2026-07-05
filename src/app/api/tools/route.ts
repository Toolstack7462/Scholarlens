import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete } from "@/lib/nvidia";
import {
  gapFinderSystem,
  abstractImproverSystem,
  methodologySystem,
  outlineSystem,
  feedbackSystem,
  litReviewSystem,
} from "@/lib/prompts";
import { retrieveSources, extractSupport, citedSources, type Source } from "@/lib/rag";
import { toolSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

// Recent tool runs for a project (claim checks excluded — their output is
// structured JSON rendered by the Claim Verifier tab, not markdown).
export async function GET(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  const { data: runs } = await supabase
    .from("tool_runs")
    .select("id, tool, input, output, sources, created_at")
    .eq("project_id", projectId)
    .neq("tool", "claim_check")
    .order("created_at", { ascending: false })
    .limit(10);

  return NextResponse.json({ runs: runs ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`tools:${user.id}`, 10, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const parsed = await parseBody(request, toolSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, tool, input } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, research_question, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "tool");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  const { count: readyDocs } = await supabase
    .from("documents")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .eq("status", "ready");

  try {
    let output = "";
    let support: string | null = null;
    let sources: Source[] = [];

    if (tool === "gap_finder") {
      if (!readyDocs) {
        return NextResponse.json(
          { error: "Upload at least one PDF first — gaps are derived from your library, not invented." },
          { status: 422 }
        );
      }
      const focus = input || project.research_question || project.title;
      const retrieved = await retrieveSources(supabase, projectId, focus, 16);
      const answer = await chatComplete(
        [
          { role: "system", content: gapFinderSystem(retrieved.context) },
          { role: "user", content: `Research focus: ${focus}\n\nIdentify the research gaps.` },
        ],
        { temperature: 0.3, maxTokens: 3000 }
      );
      const parsed = extractSupport(answer);
      output = parsed.content;
      support = parsed.support;
      sources = citedSources(output, retrieved.sources);
    } else if (tool === "abstract_improver") {
      if (input.length < 80) {
        return NextResponse.json(
          { error: "Paste your draft abstract (at least a few sentences)." },
          { status: 422 }
        );
      }
      output = await chatComplete(
        [
          { role: "system", content: abstractImproverSystem() },
          { role: "user", content: input },
        ],
        { temperature: 0.4, maxTokens: 2500 }
      );
    } else if (tool === "lit_review") {
      if (!readyDocs) {
        return NextResponse.json(
          { error: "Upload PDFs first — the review is synthesized from your library only." },
          { status: 422 }
        );
      }
      const focus = input || project.research_question || project.title;
      const retrieved = await retrieveSources(supabase, projectId, focus, 16);
      const answer = await chatComplete(
        [
          { role: "system", content: litReviewSystem(retrieved.context) },
          { role: "user", content: `Topic: ${focus}\n\nWrite the mini literature review.` },
        ],
        { temperature: 0.3, maxTokens: 3500 }
      );
      const parsed = extractSupport(answer);
      output = parsed.content;
      support = parsed.support;
      sources = citedSources(output, retrieved.sources);
    } else if (tool === "outline") {
      if (input.length < 15) {
        return NextResponse.json(
          { error: "Describe the document type and your research topic (e.g. \"Masters thesis on X in Y\")." },
          { status: 422 }
        );
      }
      output = await chatComplete(
        [
          { role: "system", content: outlineSystem() },
          { role: "user", content: input },
        ],
        { temperature: 0.35, maxTokens: 3000 }
      );
    } else if (tool === "feedback") {
      if (input.length < 200) {
        return NextResponse.json(
          { error: "Paste a full draft section (at least a couple of paragraphs) for meaningful feedback." },
          { status: 422 }
        );
      }
      output = await chatComplete(
        [
          { role: "system", content: feedbackSystem() },
          { role: "user", content: input },
        ],
        { temperature: 0.3, maxTokens: 3000 }
      );
    } else {
      // methodology
      if (input.length < 20) {
        return NextResponse.json(
          { error: "Describe your research question and any constraints (sample, time, resources)." },
          { status: 422 }
        );
      }
      let context = "";
      if (readyDocs) {
        const retrieved = await retrieveSources(
          supabase,
          projectId,
          `research methodology methods study design: ${input}`,
          6
        );
        context = retrieved.context;
        sources = retrieved.sources;
      }
      output = await chatComplete(
        [
          { role: "system", content: methodologySystem(context) },
          { role: "user", content: input },
        ],
        { temperature: 0.35, maxTokens: 2500 }
      );
      sources = citedSources(output, sources);
    }

    const sourcesJson = sources.map(({ ref, documentId, filename, pageFrom, pageTo }) => ({
      ref,
      documentId,
      filename,
      pageFrom,
      pageTo,
    }));

    await supabase.from("tool_runs").insert({
      project_id: projectId,
      user_id: user.id,
      tool,
      input,
      output,
      sources: sourcesJson,
    });

    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "tool",
    });

    return NextResponse.json({ output, support, sources: sourcesJson });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
