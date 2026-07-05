import { NextResponse } from "next/server";
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { requireUser } from "@/lib/supabase/server";
import { paragraphsFrom } from "@/lib/docx-build";
import { blockingClaims, type Outline, type SectionEvidence } from "@/lib/manuscript";
import { manuscriptExportSchema, parseBody } from "@/lib/validate";
import { logAudit } from "@/lib/audit";
import { rateLimit, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const limited = rateLimit(`ms-export:${user.id}`, 10, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSeconds);

  const { id } = await params;
  const parsed = await parseBody(request, manuscriptExportSchema);
  if (parsed.error !== null) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { confirm } = parsed.data;

  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!manuscript) return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });

  const { data: sections } = await supabase
    .from("manuscript_sections")
    .select("key, title, position, content, evidence")
    .eq("manuscript_id", id)
    .order("position", { ascending: true });

  if (!sections || sections.length === 0) {
    return NextResponse.json({ error: "No sections to export yet" }, { status: 422 });
  }

  // Evidence gate: unsupported/unconfirmed claims block export unless the
  // user has explicitly confirmed they reviewed them.
  const blocking = blockingClaims(
    sections.map((s) => ({ title: s.title, evidence: s.evidence as SectionEvidence | null }))
  );
  if (blocking.length > 0 && !confirm) {
    return NextResponse.json(
      {
        error: "Unresolved evidence issues block export. Review them (step 7), then confirm to export anyway.",
        blocking,
      },
      { status: 409 }
    );
  }

  const outline = manuscript.outline as Outline | null;
  const title =
    manuscript.title || outline?.titleOptions?.[0] || "Manuscript draft";

  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }),
  ];
  if (manuscript.journal_name) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({ text: `Prepared for submission to: ${manuscript.journal_name}`, italics: true }),
        ],
        spacing: { after: 240 },
      })
    );
  }
  if (outline?.keywords?.length) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: `Keywords: ${outline.keywords.join(", ")}` })],
        spacing: { after: 240 },
      })
    );
  }

  for (const section of sections) {
    children.push(
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(section.title)] })
    );
    children.push(...paragraphsFrom(section.content));
  }

  if (manuscript.cover_letter) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun("Cover letter (submit separately)")],
      })
    );
    children.push(...paragraphsFrom(manuscript.cover_letter));
  }

  // Source map appendix: where each section's material came from.
  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("Source map (remove before submission)")] })
  );
  for (const section of sections) {
    const evidence = section.evidence as SectionEvidence | null;
    if (!evidence?.sources?.length) continue;
    children.push(
      new Paragraph({
        children: [new TextRun({ text: section.title, bold: true })],
        spacing: { before: 160 },
      })
    );
    for (const src of evidence.sources) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          children: [
            new TextRun(
              `[${src.ref}] ${src.origin === "thesis" ? "Thesis" : "Reference"}: ${src.filename}, p. ${src.pageFrom}`
            ),
          ],
        })
      );
    }
  }
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: "Drafted with ScholarLens from the author's thesis and uploaded references. All content must be verified by the author before submission. This draft does not guarantee acceptance by any journal.",
          italics: true,
        }),
      ],
      spacing: { before: 240 },
    })
  );

  const doc = new Document({ sections: [{ children }] });
  const buffer = await Packer.toBuffer(doc);

  await supabase
    .from("manuscripts")
    .update({ status: "exported", updated_at: new Date().toISOString() })
    .eq("id", id);
  await logAudit(supabase, {
    userId: user.id,
    actorEmail: user.email,
    projectId: manuscript.project_id,
    action: "manuscript.export",
    details: { title, confirmedWithIssues: blocking.length > 0 },
  });

  const safeName = title.replace(/[^a-z0-9-_ ]/gi, "").trim().replace(/\s+/g, "-") || "manuscript";
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${safeName}.docx"`,
    },
  });
}
