import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { chatComplete } from "@/lib/nvidia";
import { matrixSystem } from "@/lib/prompts";
import { extractJson } from "@/lib/json";
import { matrixGenerateSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

const FIELDS = [
  "title",
  "year",
  "objective",
  "methods",
  "sample",
  "findings",
  "limitations",
  "summary",
] as const;

type MatrixData = Record<(typeof FIELDS)[number], string>;

export async function GET(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  const { data: rows } = await supabase
    .from("matrix_rows")
    .select("document_id, data, updated_at")
    .eq("project_id", projectId);

  return NextResponse.json({ rows: rows ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`matrix:${user.id}`, 10, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const parsed = await parseBody(request, matrixGenerateSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { projectId, documentId } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "tool");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  const { data: doc } = await supabase
    .from("documents")
    .select("id, filename, status")
    .eq("id", documentId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (!doc || doc.status !== "ready") {
    return NextResponse.json({ error: "Document not found or not ready" }, { status: 404 });
  }

  try {
    // Head of the paper (title/abstract/intro/methods) + tail (conclusions).
    const { data: head } = await supabase
      .from("chunks")
      .select("content, page_from, chunk_index")
      .eq("document_id", documentId)
      .order("chunk_index", { ascending: true })
      .limit(10);
    const { data: tail } = await supabase
      .from("chunks")
      .select("content, page_from, chunk_index")
      .eq("document_id", documentId)
      .order("chunk_index", { ascending: false })
      .limit(4);

    const seen = new Set<number>();
    const excerpts = [...(head ?? []), ...(tail ?? [])]
      .filter((c) => (seen.has(c.chunk_index) ? false : (seen.add(c.chunk_index), true)))
      .sort((a, b) => a.chunk_index - b.chunk_index)
      .map((c) => `(p. ${c.page_from}) ${c.content}`)
      .join("\n---\n");

    const answer = await chatComplete(
      [
        { role: "system", content: matrixSystem() },
        { role: "user", content: `Filename: ${doc.filename}\n\nEXCERPTS:\n${excerpts}` },
      ],
      { temperature: 0.1, maxTokens: 1500 }
    );

    const raw = extractJson<Partial<MatrixData>>(answer);
    if (!raw || typeof raw !== "object") {
      throw new Error("The model returned an unreadable matrix row — please try again.");
    }

    const data: MatrixData = Object.fromEntries(
      FIELDS.map((f) => [f, String(raw[f] ?? "Not stated").slice(0, 1500)])
    ) as MatrixData;

    const { error: upsertError } = await supabase.from("matrix_rows").upsert(
      {
        document_id: documentId,
        project_id: projectId,
        user_id: user.id,
        data,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "document_id" }
    );
    if (upsertError) throw new Error(`Saving matrix row failed: ${upsertError.message}`);

    await recordUsage(supabase, {
      userId: user.id,
      orgId: project.org_id,
      projectId,
      kind: "tool",
    });

    return NextResponse.json({ documentId, data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Matrix generation failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
