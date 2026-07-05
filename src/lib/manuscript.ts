// Domain types and pure helpers for the Manuscript Studio.
// Pure functions live here so they are unit-testable without Supabase/NVIDIA.

export type EvidenceLabel =
  | "supported_thesis"
  | "supported_reference"
  | "supported_guideline"
  | "needs_citation"
  | "needs_confirmation"
  | "revise";

export const EVIDENCE_LABELS: EvidenceLabel[] = [
  "supported_thesis",
  "supported_reference",
  "supported_guideline",
  "needs_citation",
  "needs_confirmation",
  "revise",
];

// Claims with these labels block export unless the user explicitly confirms.
export const BLOCKING_LABELS: EvidenceLabel[] = [
  "needs_citation",
  "needs_confirmation",
  "revise",
];

export type Claim = {
  claim: string;
  label: EvidenceLabel;
  source?: string; // e.g. "S2" or short note
};

export type SectionEvidence = {
  stale?: boolean; // content was hand-edited after the claims audit
  claims: Claim[];
  sources: {
    ref: string;
    documentId: string;
    filename: string;
    pageFrom: number;
    pageTo: number;
    origin: "thesis" | "reference";
  }[];
};

export type OutlineSection = {
  key: string;
  title: string;
  goal: string;
  wordTarget: number | null;
  mapsFrom: string[];
  notes: string;
};

export type Outline = {
  articleType: string;
  titleOptions: string[];
  keywords: string[];
  sections: OutlineSection[];
};

export type ComplianceItem = {
  requirement: string;
  status: "met" | "missing" | "unclear";
  detail: string;
};

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function blockingClaims(
  sections: { title: string; evidence: SectionEvidence | null }[]
): { section: string; claim: string; label: EvidenceLabel }[] {
  const out: { section: string; claim: string; label: EvidenceLabel }[] = [];
  for (const section of sections) {
    for (const claim of section.evidence?.claims ?? []) {
      if (BLOCKING_LABELS.includes(claim.label)) {
        out.push({ section: section.title, claim: claim.claim, label: claim.label });
      }
    }
  }
  return out;
}

export function complianceScore(items: ComplianceItem[]): {
  met: number;
  missing: number;
  unclear: number;
  score: number; // 0-100; unclear counts half
} {
  const met = items.filter((i) => i.status === "met").length;
  const missing = items.filter((i) => i.status === "missing").length;
  const unclear = items.filter((i) => i.status === "unclear").length;
  const total = met + missing + unclear;
  const score = total === 0 ? 0 : Math.round(((met + unclear * 0.5) / total) * 100);
  return { met, missing, unclear, score };
}

// DOCX has no fixed pages; split extracted text into pseudo-pages at paragraph
// boundaries so the existing (page-numbered) chunk pipeline can ingest it.
export function splitTextIntoPseudoPages(text: string, target = 2800): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pages: string[] = [];
  let current = "";

  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > target) {
      pages.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
    while (current.length > target * 1.6) {
      pages.push(current.slice(0, target));
      current = current.slice(target);
    }
  }
  if (current.trim()) pages.push(current);
  return pages;
}
