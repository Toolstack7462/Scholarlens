import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete } from "@/lib/nvidia";
import { writingSystem } from "@/lib/prompts";
import { retrieveSources, citedSources, type Source } from "@/lib/rag";
import { writingSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`writing:${user.id}`, 15, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const parsed = await parseBody(request, writingSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, action, text } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "tool");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  try {
    let context = "";
    let sources: Source[] = [];

    // "cite" always needs the corpus; "continue" uses it when available.
    if (action === "cite" || action === "continue") {
      const { count } = await supabase
        .from("documents")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId)
        .eq("status", "ready");

      if (action === "cite" && !count) {
        return NextResponse.json(
          { error: "Upload PDFs first — citation suggestions come from your library only." },
          { status: 422 }
        );
      }

      if (count) {
        // Query with the tail of the passage — that is what needs support next.
        const query = text.slice(-1500);
        const retrieved = await retrieveSources(supabase, projectId, query, action === "cite" ? 6 : 5);
        context = retrieved.context;
        sources = retrieved.sources;
      }
    }

    const output = await chatComplete(
      [
        { role: "system", content: writingSystem(action, context) },
        { role: "user", content: text },
      ],
      {
        temperature: action === "continue" ? 0.5 : 0.3,
        maxTokens: action === "continue" ? 1200 : 2000,
      }
    );

    const used = sources.length > 0 ? citedSources(output, sources) : [];
    const sourcesJson = used.map(({ ref, documentId, filename, pageFrom, pageTo }) => ({
      ref,
      documentId,
      filename,
      pageFrom,
      pageTo,
    }));

    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "tool",
    });

    return NextResponse.json({
      output,
      sources: action === "cite" || action === "continue" ? sourcesJson : [],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Writing action failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
