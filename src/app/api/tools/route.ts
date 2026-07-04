import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete } from "@/lib/nvidia";
import {
  gapFinderSystem,
  abstractImproverSystem,
  methodologySystem,
} from "@/lib/prompts";
import { retrieveSources, extractSupport, citedSources, type Source } from "@/lib/rag";

export const runtime = "nodejs";
export const maxDuration = 120;

const TOOLS = new Set(["gap_finder", "abstract_improver", "methodology"]);

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const projectId = String(body?.projectId ?? "");
  const tool = String(body?.tool ?? "");
  const input = (body?.input ?? "").trim().slice(0, 12000);

  if (!projectId || !TOOLS.has(tool)) {
    return NextResponse.json({ error: "projectId and a valid tool are required" }, { status: 400 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, research_question")
    .eq("id", projectId)
    .single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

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

    return NextResponse.json({ output, support, sources: sourcesJson });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
