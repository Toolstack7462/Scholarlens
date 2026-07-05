import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { embedTexts } from "@/lib/nvidia";
import { reason, fast, rerank } from "@/lib/model-router";
import {
  thesisStructureSystem,
  journalRequirementsSystem,
  outlineSystem,
  titleKeywordsSystem,
  sectionDraftSystem,
  complianceSystem,
  coverLetterSystem,
} from "@/lib/prompts-manuscript";
import { extractJson } from "@/lib/json";
import {
  countWords,
  complianceScore,
  EVIDENCE_LABELS,
  type Claim,
  type Outline,
  type OutlineSection,
  type ComplianceItem,
  type SectionEvidence,
} from "@/lib/manuscript";
import { manuscriptRunSchema, parseBody } from "@/lib/validate";
import { getEffectivePlan } from "@/lib/plans";
import { checkMonthlyQuota, recordUsage } from "@/lib/usage";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;

// Fetch journal guidelines from a URL with a basic SSRF guard.
async function fetchGuidelines(url: string): Promise<string> {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http(s) URLs are allowed");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("URL host not allowed");
  }
  const res = await fetch(url, {
    headers: { "User-Agent": "ScholarLens/1.0 (journal guideline fetch)" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Fetching guidelines failed (${res.status})`);
  const html = await res.text();
  // Crude but dependency-free HTML -> text.
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60_000);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`manuscript:${user.id}`, 12, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const { id } = await params;
  const parsed = await parseBody(request, manuscriptRunSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.data;

  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!manuscript) return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });

  const { data: project } = await supabase
    .from("projects")
    .select("id, org_id, research_question")
    .eq("id", manuscript.project_id)
    .maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const plan = await getEffectivePlan(supabase, user.id, project.org_id);
  const quotaError = await checkMonthlyQuota(supabase, user.id, plan, "tool");
  if (quotaError) return NextResponse.json({ error: quotaError }, { status: 403 });

  const save = async (patch: Record<string, unknown>) => {
    const { error } = await supabase
      .from("manuscripts")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(`Saving failed: ${error.message}`);
  };

  try {
    // ------------------------------------------------------ Step 3: analyze
    if (body.action === "analyze") {
      if (!manuscript.thesis_document_id) {
        return NextResponse.json({ error: "Select a thesis document first" }, { status: 422 });
      }
      const { data: chunks } = await supabase
        .from("chunks")
        .select("chunk_index, page_from, content")
        .eq("document_id", manuscript.thesis_document_id)
        .order("chunk_index", { ascending: true });
      if (!chunks || chunks.length === 0) {
        return NextResponse.json(
          { error: "The thesis document has no indexed text yet" },
          { status: 422 }
        );
      }

      // Compressed listing; sample evenly if the thesis is very long.
      const MAX = 150;
      const step = Math.max(1, Math.ceil(chunks.length / MAX));
      const listing = chunks
        .filter((_, i) => i % step === 0)
        .map((c) => `#${c.chunk_index} (p.${c.page_from}): ${c.content.slice(0, 140)}`)
        .join("\n");

      const answer = await fast(
        [
          { role: "system", content: thesisStructureSystem() },
          { role: "user", content: listing },
        ],
        { temperature: 0.1, maxTokens: 2000 }
      );
      const structure = extractJson<Record<string, unknown>>(answer);
      if (!structure) throw new Error("Structure detection returned unreadable output — retry.");

      await save({ thesis_structure: structure });
      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ thesisStructure: structure });
    }

    // ------------------------------------------------------ Step 4: journal
    if (body.action === "journal") {
      let source = body.guidelinesText;
      if (!source && body.guidelinesUrl) {
        source = await fetchGuidelines(body.guidelinesUrl);
      }
      if (!source || source.length < 100) {
        return NextResponse.json(
          { error: "Paste the journal's author guidelines (or a working guidelines URL)." },
          { status: 422 }
        );
      }

      const answer = await reason(
        [
          { role: "system", content: journalRequirementsSystem() },
          { role: "user", content: source },
        ],
        { temperature: 0.1, maxTokens: 2000 }
      );
      const requirements = extractJson<Record<string, unknown>>(answer);
      if (!requirements) throw new Error("Requirement extraction returned unreadable output — retry.");

      await save({ journal_requirements: requirements, guidelines_source: source.slice(0, 60_000) });
      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ journalRequirements: requirements });
    }

    // ------------------------------------------------------ Step 5: outline
    if (body.action === "outline") {
      if (!manuscript.thesis_structure) {
        return NextResponse.json({ error: "Run thesis analysis first (step 3)" }, { status: 422 });
      }

      const context = `THESIS STRUCTURE:\n${JSON.stringify(manuscript.thesis_structure)}\n\nJOURNAL REQUIREMENTS:\n${JSON.stringify(manuscript.journal_requirements ?? "not provided")}\n\nRESEARCH QUESTION: ${project.research_question ?? "not stated"}`;

      const [outlineAnswer, metaAnswer] = await Promise.all([
        reason(
          [
            { role: "system", content: outlineSystem() },
            { role: "user", content: context },
          ],
          { temperature: 0.2, maxTokens: 2500 }
        ),
        fast(
          [
            { role: "system", content: titleKeywordsSystem() },
            { role: "user", content: JSON.stringify(manuscript.thesis_structure) },
          ],
          { temperature: 0.4, maxTokens: 600 }
        ),
      ]);

      const outlineJson = extractJson<{ articleType?: string; sections?: OutlineSection[] }>(outlineAnswer);
      if (!outlineJson?.sections || outlineJson.sections.length === 0) {
        throw new Error("Outline generation returned unreadable output — retry.");
      }
      const metaJson = extractJson<{ titleOptions?: string[]; keywords?: string[] }>(metaAnswer);

      const outline: Outline = {
        articleType: String(outlineJson.articleType ?? "Original research"),
        titleOptions: (metaJson?.titleOptions ?? []).slice(0, 5).map(String),
        keywords: (metaJson?.keywords ?? []).slice(0, 8).map(String),
        sections: outlineJson.sections.slice(0, 12).map((s, i) => ({
          key: String(s.key ?? `section_${i}`).toLowerCase().replace(/[^a-z0-9_]/g, "_"),
          title: String(s.title ?? `Section ${i + 1}`),
          goal: String(s.goal ?? ""),
          wordTarget: typeof s.wordTarget === "number" ? s.wordTarget : null,
          mapsFrom: Array.isArray(s.mapsFrom) ? s.mapsFrom.map(String) : [],
          notes: String(s.notes ?? ""),
        })),
      };

      await save({ outline });

      // Outline regeneration can change section keys — delete sections that no
      // longer exist in the plan so they don't leak into review/export.
      const validKeys = new Set(outline.sections.map((s) => s.key));
      const { data: existingSections } = await supabase
        .from("manuscript_sections")
        .select("id, key")
        .eq("manuscript_id", id);
      const orphanIds = (existingSections ?? [])
        .filter((s) => !validKeys.has(s.key))
        .map((s) => s.id);
      if (orphanIds.length > 0) {
        await supabase.from("manuscript_sections").delete().in("id", orphanIds);
      }

      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ outline });
    }

    // ------------------------------------------------------ Step 6: section
    if (body.action === "section") {
      const outline = manuscript.outline as Outline | null;
      if (!outline?.sections?.length) {
        return NextResponse.json({ error: "Generate the outline first (step 5)" }, { status: 422 });
      }
      const item = outline.sections.find((s) => s.key === body.sectionKey);
      if (!item) return NextResponse.json({ error: "Unknown section key" }, { status: 400 });

      // Retrieve broadly, then rerank down to the drafting context.
      const query = `${item.title}: ${item.goal}`.slice(0, 1500);
      const [queryEmbedding] = await embedTexts([query], "query");
      const { data: matches, error: matchError } = await supabase.rpc("match_chunks", {
        p_project_id: project.id,
        p_query_embedding: queryEmbedding,
        p_match_count: 20,
      });
      if (matchError) throw new Error(`Retrieval failed: ${matchError.message}`);

      type Match = {
        document_id: string;
        filename: string;
        page_from: number;
        page_to: number;
        content: string;
      };
      let pool = (matches ?? []) as Match[];
      if (pool.length === 0) {
        return NextResponse.json(
          { error: "No source material found. Upload the thesis (and references) to the project library first." },
          { status: 422 }
        );
      }

      const order = await rerank(query, pool.map((m) => m.content));
      if (order) pool = order.map((i) => pool[i]).filter(Boolean);
      const top = pool.slice(0, 8);

      const sources: SectionEvidence["sources"] = top.map((m, i) => ({
        ref: `S${i + 1}`,
        documentId: m.document_id,
        filename: m.filename,
        pageFrom: m.page_from,
        pageTo: m.page_to,
        origin: m.document_id === manuscript.thesis_document_id ? "thesis" : "reference",
      }));

      const context = top
        .map(
          (m, i) =>
            `[S${i + 1}] (${sources[i].origin.toUpperCase()}) ${m.filename}, p. ${m.page_from}:\n${m.content}`
        )
        .join("\n\n---\n\n");

      const answer = await reason(
        [
          {
            role: "system",
            content: sectionDraftSystem(context, JSON.stringify(manuscript.journal_requirements ?? "")),
          },
          {
            role: "user",
            content: `SECTION PLAN:\nTitle: ${item.title}\nGoal: ${item.goal}\nWord target: ${item.wordTarget ?? "not set"}\nDraws on: ${item.mapsFrom.join(", ") || "whole thesis"}\nNotes: ${item.notes}\n\nDraft this section now.`,
          },
        ],
        { temperature: 0.25, maxTokens: 3500 }
      );

      // Split the draft from the trailing CLAIMS audit.
      const claimsIdx = answer.lastIndexOf("CLAIMS:");
      const content = (claimsIdx === -1 ? answer : answer.slice(0, claimsIdx)).trim();
      const rawClaims =
        claimsIdx === -1 ? null : extractJson<Claim[]>(answer.slice(claimsIdx + 7));
      const claims: Claim[] = Array.isArray(rawClaims)
        ? rawClaims
            .filter((c) => c && typeof c.claim === "string")
            .map((c) => ({
              claim: String(c.claim).slice(0, 500),
              label: EVIDENCE_LABELS.includes(c.label) ? c.label : "needs_confirmation",
              source: c.source ? String(c.source).slice(0, 100) : undefined,
            }))
        : [
            {
              claim: "The model did not return a claims audit for this section.",
              label: "needs_confirmation" as const,
              source: "system",
            },
          ];

      const evidence: SectionEvidence = { claims, sources };

      const { error: upsertError } = await supabase.from("manuscript_sections").upsert(
        {
          manuscript_id: id,
          project_id: project.id,
          user_id: user.id,
          key: item.key,
          title: item.title,
          position: outline.sections.findIndex((s) => s.key === item.key),
          content,
          evidence,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "manuscript_id,key" }
      );
      if (upsertError) throw new Error(`Saving section failed: ${upsertError.message}`);

      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ section: { key: item.key, title: item.title, content, evidence } });
    }

    // ------------------------------------------------------ Step 8: compliance
    if (body.action === "compliance") {
      if (!manuscript.journal_requirements) {
        return NextResponse.json({ error: "Extract journal requirements first (step 2)" }, { status: 422 });
      }
      const { data: sections } = await supabase
        .from("manuscript_sections")
        .select("key, title, content")
        .eq("manuscript_id", id)
        .order("position", { ascending: true });
      if (!sections || sections.length === 0) {
        return NextResponse.json({ error: "Generate manuscript sections first (step 6)" }, { status: 422 });
      }

      const allText = sections.map((s) => s.content).join("\n\n");
      const stats = {
        sectionOrder: sections.map((s) => s.title),
        wordCounts: Object.fromEntries(sections.map((s) => [s.title, countWords(s.content)])),
        totalWords: countWords(allText),
        statementsDetected: {
          ethics: /ethic(s|al)\s+(approval|committee|clearance)|IRB/i.test(allText),
          consent: /informed consent|consent (was|were) obtained/i.test(allText),
          dataAvailability: /data (are|is|will be)?\s*availab/i.test(allText),
          conflictOfInterest: /conflicts? of interest|competing interests?/i.test(allText),
          funding: /fund(ing|ed by)|grant (no|number)/i.test(allText),
        },
      };

      const answer = await reason(
        [
          { role: "system", content: complianceSystem() },
          {
            role: "user",
            content: `JOURNAL REQUIREMENTS:\n${JSON.stringify(manuscript.journal_requirements)}\n\nSYSTEM-COMPUTED MANUSCRIPT DATA:\n${JSON.stringify(stats)}`,
          },
        ],
        { temperature: 0.1, maxTokens: 2000 }
      );

      const result = extractJson<{ items?: ComplianceItem[]; coverLetterReady?: boolean }>(answer);
      if (!result?.items) throw new Error("Compliance check returned unreadable output — retry.");

      const items = result.items
        .filter((i) => i && typeof i.requirement === "string")
        .map((i) => ({
          requirement: String(i.requirement).slice(0, 200),
          status: (["met", "missing", "unclear"].includes(i.status) ? i.status : "unclear") as ComplianceItem["status"],
          detail: String(i.detail ?? "").slice(0, 400),
        }));
      const score = complianceScore(items);
      const compliance = { items, score, coverLetterReady: Boolean(result.coverLetterReady), stats };

      await save({ compliance });
      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ compliance });
    }

    // ------------------------------------------------------ Step 10: cover letter
    if (body.action === "cover_letter") {
      const { data: sections } = await supabase
        .from("manuscript_sections")
        .select("key, title, content")
        .eq("manuscript_id", id)
        .order("position", { ascending: true });
      if (!sections || sections.length === 0) {
        return NextResponse.json({ error: "Generate manuscript sections first (step 6)" }, { status: 422 });
      }

      const outline = manuscript.outline as { articleType?: string } | null;
      // Ground the letter in the manuscript's own framing sections.
      const framing = sections
        .filter((s) => /abstract|introduction|conclusion/i.test(s.key + s.title))
        .slice(0, 3)
        .map((s) => `${s.title}:\n${s.content.slice(0, 4000)}`)
        .join("\n\n");

      const letter = await reason(
        [
          { role: "system", content: coverLetterSystem() },
          {
            role: "user",
            content: `Title: ${manuscript.title ?? "not chosen yet"}\nJournal: ${manuscript.journal_name ?? "not stated"}\nArticle type: ${outline?.articleType ?? "not stated"}\nJournal requirements: ${JSON.stringify(manuscript.journal_requirements ?? "not provided")}\n\nMANUSCRIPT TEXT:\n${framing || sections[0].content.slice(0, 4000)}`,
          },
        ],
        { temperature: 0.3, maxTokens: 1200 }
      );

      await save({ cover_letter: letter });
      await recordUsage(supabase, { userId: user.id, orgId: project.org_id, projectId: project.id, kind: "tool" });
      return NextResponse.json({ coverLetter: letter });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Manuscript action failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
