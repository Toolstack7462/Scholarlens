"use client";

import { useState } from "react";
import { Markdown } from "@/components/markdown";
import type {
  Claim,
  ComplianceItem,
  EvidenceLabel,
  Outline,
  SectionEvidence,
} from "@/lib/manuscript";

type DocOption = { id: string; filename: string; status: string; page_count: number | null };

type Manuscript = {
  id: string;
  thesis_document_id: string | null;
  title: string | null;
  journal_name: string | null;
  journal_requirements: Record<string, unknown> | null;
  thesis_structure: {
    title?: string;
    studyType?: string;
    sections?: { name: string; startPage: number; endPage: number; summary: string }[];
  } | null;
  outline: Outline | null;
  compliance: {
    items: ComplianceItem[];
    score: { met: number; missing: number; unclear: number; score: number };
    coverLetterReady: boolean;
  } | null;
  cover_letter: string | null;
  status: string;
};

type Section = {
  id: string;
  key: string;
  title: string;
  position: number;
  content: string;
  evidence: SectionEvidence | null;
};

const STEPS = [
  "Thesis",
  "Journal",
  "Structure",
  "Requirements",
  "Outline",
  "Sections",
  "Evidence",
  "Compliance",
  "Edit",
  "Export",
];

const LABEL_META: Record<EvidenceLabel, { label: string; className: string }> = {
  supported_thesis: { label: "Supported by thesis", className: "bg-green-50 text-green-800 border-green-200" },
  supported_reference: { label: "Supported by reference", className: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  supported_guideline: { label: "Supported by guideline", className: "bg-sky-50 text-sky-800 border-sky-200" },
  needs_citation: { label: "Needs citation", className: "bg-amber-50 text-amber-800 border-amber-200" },
  needs_confirmation: { label: "Needs your confirmation", className: "bg-orange-50 text-orange-800 border-orange-200" },
  revise: { label: "Remove or revise", className: "bg-red-50 text-red-800 border-red-200" },
};

const STATUS_META = {
  met: "bg-green-50 text-green-800 border-green-200",
  missing: "bg-red-50 text-red-800 border-red-200",
  unclear: "bg-stone-100 text-stone-600 border-stone-200",
} as const;

export function ManuscriptStudio({
  projectId,
  documents,
  initialManuscript,
  initialSections,
}: {
  projectId: string;
  documents: DocOption[];
  initialManuscript: Manuscript | null;
  initialSections: Section[];
}) {
  const [manuscript, setManuscript] = useState<Manuscript | null>(initialManuscript);
  const [sections, setSections] = useState<Section[]>(initialSections);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guidelinesText, setGuidelinesText] = useState("");
  const [guidelinesUrl, setGuidelinesUrl] = useState("");
  const [editKey, setEditKey] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [blocking, setBlocking] = useState<{ section: string; claim: string; label: string }[] | null>(null);
  const [confirmExport, setConfirmExport] = useState(false);
  const [sectionProgress, setSectionProgress] = useState("");

  async function api(path: string, init?: RequestInit) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(data?.error ?? "Request failed") as Error & { data?: unknown; status?: number };
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function withBusy<T>(key: string, fn: () => Promise<T>): Promise<T | null> {
    setBusy(key);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function reloadManuscript(id: string) {
    const data = await api(`/api/manuscripts/${id}`);
    setManuscript(data.manuscript);
    setSections(data.sections);
  }

  async function createManuscript() {
    await withBusy("create", async () => {
      const data = await api("/api/manuscripts", {
        method: "POST",
        body: JSON.stringify({ projectId }),
      });
      setManuscript(data.manuscript);
    });
  }

  async function patch(body: Record<string, unknown>) {
    if (!manuscript) return;
    await withBusy("patch", async () => {
      await api(`/api/manuscripts/${manuscript.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      await reloadManuscript(manuscript.id);
    });
  }

  async function run(action: string, extra: Record<string, unknown> = {}, busyKey?: string) {
    if (!manuscript) return;
    await withBusy(busyKey ?? action, async () => {
      await api(`/api/manuscripts/${manuscript.id}/run`, {
        method: "POST",
        body: JSON.stringify({ action, ...extra }),
      });
      await reloadManuscript(manuscript.id);
    });
  }

  async function generateAllSections() {
    if (!manuscript?.outline) return;
    setBusy("all-sections");
    setError(null);
    // Skip already-generated sections ("missing" means missing).
    const existing = new Set(sections.map((s) => s.key));
    const targets = manuscript.outline.sections.filter((s) => !existing.has(s.key));
    try {
      for (let i = 0; i < targets.length; i++) {
        setSectionProgress(`${i + 1}/${targets.length}`);
        await api(`/api/manuscripts/${manuscript.id}/run`, {
          method: "POST",
          body: JSON.stringify({ action: "section", sectionKey: targets[i].key }),
        });
        await reloadManuscript(manuscript.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setBusy(null);
      setSectionProgress("");
    }
  }

  async function exportDocx() {
    if (!manuscript) return;
    setBusy("export");
    setError(null);
    setBlocking(null);
    try {
      const res = await fetch(`/api/manuscripts/${manuscript.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: confirmExport }),
      });
      if (res.status === 409) {
        const data = await res.json();
        setBlocking(data.blocking ?? []);
        setError(data.error);
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "Export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "manuscript.docx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  const allClaims: { section: string; claim: Claim }[] = sections.flatMap((s) =>
    (s.evidence?.claims ?? []).map((claim) => ({ section: s.title, claim }))
  );

  if (!manuscript) {
    return (
      <div className="rounded-lg border border-stone-200 bg-white p-8 text-center max-w-xl mx-auto">
        <h2 className="font-serif text-2xl font-semibold text-stone-900">
          Turn your thesis into a journal manuscript
        </h2>
        <p className="mt-3 text-sm text-stone-600 leading-relaxed">
          A 10-step, evidence-locked pipeline: upload your thesis, add the target journal&apos;s
          guidelines, and generate an outline and sections drafted only from your own text —
          every claim labelled with its evidence source, checked against the journal&apos;s
          requirements before export.
        </p>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <button
          onClick={createManuscript}
          disabled={busy !== null}
          className="mt-5 rounded-md bg-indigo-950 px-6 py-2.5 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Start a manuscript"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Stepper */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {STEPS.map((label, i) => (
          <button
            key={label}
            onClick={() => setStep(i)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium border transition-colors ${
              step === i
                ? "border-indigo-900 bg-indigo-950 text-white"
                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
            }`}
          >
            {i + 1}. {label}
          </button>
        ))}
      </div>

      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      {/* Step 1: thesis */}
      {step === 0 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <h3 className="font-serif font-semibold text-stone-900">1 · Select your thesis</h3>
          <p className="mt-1 text-xs text-stone-500">
            Upload the thesis (PDF or DOCX) via the project library, then select it here. Other
            documents in the library are treated as supporting references.
          </p>
          {documents.length === 0 && (
            <p className="mt-3 text-sm text-stone-600">
              No ready documents in this project yet — upload the thesis in the project workspace
              first.
            </p>
          )}
          <div className="mt-3 space-y-2">
            {documents.map((doc) => (
              <label
                key={doc.id}
                className={`flex items-center gap-3 rounded-md border p-3 cursor-pointer ${
                  manuscript.thesis_document_id === doc.id
                    ? "border-indigo-900 bg-indigo-50/50"
                    : "border-stone-200 hover:border-stone-300"
                }`}
              >
                <input
                  type="radio"
                  name="thesis"
                  checked={manuscript.thesis_document_id === doc.id}
                  onChange={() => patch({ thesisDocumentId: doc.id })}
                />
                <span className="text-sm text-stone-800 break-all">{doc.filename}</span>
                {doc.page_count && (
                  <span className="text-xs text-stone-400 shrink-0">{doc.page_count} pages</span>
                )}
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Step 2: journal */}
      {step === 1 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
          <h3 className="font-serif font-semibold text-stone-900">2 · Target journal</h3>
          <input
            defaultValue={manuscript.journal_name ?? ""}
            onBlur={(e) => {
              if (e.target.value !== (manuscript.journal_name ?? "")) {
                patch({ journalName: e.target.value });
              }
            }}
            placeholder="Journal name (e.g. BMC Public Health)"
            className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
          <textarea
            rows={8}
            value={guidelinesText}
            onChange={(e) => setGuidelinesText(e.target.value)}
            placeholder="Paste the journal's author guidelines / instructions for authors here…"
            className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-stone-500">or fetch from URL:</span>
            <input
              value={guidelinesUrl}
              onChange={(e) => setGuidelinesUrl(e.target.value)}
              placeholder="https://journal.example.com/authors"
              className="flex-1 min-w-56 rounded-md border border-stone-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
          </div>
          <button
            onClick={() =>
              run("journal", {
                guidelinesText: guidelinesText || undefined,
                guidelinesUrl: guidelinesUrl || undefined,
              })
            }
            disabled={busy !== null}
            className="rounded-md bg-indigo-950 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
          >
            {busy === "journal" ? "Extracting requirements…" : "Extract journal requirements"}
          </button>
          {manuscript.journal_requirements ? (
            <p className="text-xs text-green-700">
              Requirements extracted — review them in step 4.
            </p>
          ) : (
            <p className="text-xs text-stone-400">
              Nothing is invented: anything the guidelines don&apos;t state is recorded as
              &ldquo;not stated&rdquo;.
            </p>
          )}
        </div>
      )}

      {/* Step 3: structure */}
      {step === 2 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-serif font-semibold text-stone-900">3 · Thesis structure</h3>
            <button
              onClick={() => run("analyze")}
              disabled={busy !== null || !manuscript.thesis_document_id}
              className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {busy === "analyze" ? "Analyzing…" : manuscript.thesis_structure ? "Re-analyze" : "Detect structure"}
            </button>
          </div>
          {!manuscript.thesis_document_id && (
            <p className="mt-2 text-sm text-stone-500">Select a thesis in step 1 first.</p>
          )}
          {manuscript.thesis_structure && (
            <div className="mt-4">
              <p className="text-sm text-stone-700">
                <span className="font-medium">Title:</span>{" "}
                {manuscript.thesis_structure.title ?? "Not stated"} ·{" "}
                <span className="font-medium">Study type:</span>{" "}
                {manuscript.thesis_structure.studyType ?? "Not stated"}
              </p>
              <div className="mt-3 divide-y divide-stone-100">
                {(manuscript.thesis_structure.sections ?? []).map((s, i) => (
                  <div key={i} className="py-2">
                    <p className="text-sm font-medium text-stone-800">
                      {s.name}{" "}
                      <span className="font-normal text-stone-400">
                        (pp. {s.startPage}–{s.endPage})
                      </span>
                    </p>
                    <p className="text-xs text-stone-500">{s.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 4: requirements */}
      {step === 3 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <h3 className="font-serif font-semibold text-stone-900">4 · Journal requirements</h3>
          {manuscript.journal_requirements ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {Object.entries(manuscript.journal_requirements).map(([key, value]) => (
                    <tr key={key} className="border-b border-stone-100 align-top">
                      <td className="py-2 pr-4 font-medium text-stone-700 whitespace-nowrap">{key}</td>
                      <td className="py-2 text-stone-600">
                        {typeof value === "object" ? JSON.stringify(value, null, 1) : String(value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-2 text-sm text-stone-500">
              Extract the journal&apos;s requirements in step 2 first.
            </p>
          )}
        </div>
      )}

      {/* Step 5: outline */}
      {step === 4 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-serif font-semibold text-stone-900">5 · Manuscript outline</h3>
            <button
              onClick={() => run("outline")}
              disabled={busy !== null || !manuscript.thesis_structure}
              className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {busy === "outline" ? "Planning…" : manuscript.outline ? "Regenerate outline" : "Generate outline"}
            </button>
          </div>
          {!manuscript.thesis_structure && (
            <p className="mt-2 text-sm text-stone-500">Run thesis analysis (step 3) first.</p>
          )}
          {manuscript.outline && (
            <div className="mt-4 space-y-4">
              <div>
                <p className="text-xs font-medium text-stone-500 uppercase">Title options</p>
                <ul className="mt-1 space-y-1">
                  {manuscript.outline.titleOptions.map((t) => (
                    <li key={t} className="flex items-center gap-2 text-sm text-stone-700">
                      <input
                        type="radio"
                        name="title"
                        checked={manuscript.title === t}
                        onChange={() => patch({ title: t })}
                      />
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-stone-400">
                  Keywords: {manuscript.outline.keywords.join(", ")}
                </p>
              </div>
              <div className="divide-y divide-stone-100">
                {manuscript.outline.sections.map((s) => (
                  <div key={s.key} className="py-2.5">
                    <p className="text-sm font-medium text-stone-800">
                      {s.title}{" "}
                      {s.wordTarget && (
                        <span className="font-normal text-stone-400">~{s.wordTarget} words</span>
                      )}
                    </p>
                    <p className="text-xs text-stone-500">{s.goal}</p>
                    {s.mapsFrom.length > 0 && (
                      <p className="text-xs text-stone-400">From thesis: {s.mapsFrom.join(", ")}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 6: sections */}
      {step === 5 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-serif font-semibold text-stone-900">6 · Generate sections</h3>
            <button
              onClick={generateAllSections}
              disabled={busy !== null || !manuscript.outline}
              className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {busy === "all-sections" ? `Generating ${sectionProgress}…` : "Generate all missing"}
            </button>
          </div>
          {!manuscript.outline && (
            <p className="mt-2 text-sm text-stone-500">Generate the outline (step 5) first.</p>
          )}
          <div className="mt-3 space-y-2">
            {(manuscript.outline?.sections ?? []).map((item) => {
              const done = sections.find((s) => s.key === item.key);
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 rounded-md border border-stone-200 p-3"
                >
                  <div>
                    <p className="text-sm font-medium text-stone-800">{item.title}</p>
                    <p className="text-xs text-stone-400">
                      {done
                        ? `${done.content.split(/\s+/).length} words · ${done.evidence?.claims.length ?? 0} audited claims`
                        : "Not generated yet"}
                    </p>
                  </div>
                  <button
                    onClick={() => run("section", { sectionKey: item.key }, `section-${item.key}`)}
                    disabled={busy !== null}
                    className="shrink-0 rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-indigo-800 disabled:opacity-50"
                  >
                    {busy === `section-${item.key}` ? "Drafting…" : done ? "Regenerate" : "Generate"}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-stone-400">
            Each section is drafted only from retrieved thesis/reference passages (reranked before
            drafting). Missing numbers appear as [TO CONFIRM] instead of being invented.
          </p>
        </div>
      )}

      {/* Step 7: evidence */}
      {step === 6 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <h3 className="font-serif font-semibold text-stone-900">7 · Evidence verification</h3>
          {sections.some((s) => s.evidence?.stale) && (
            <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Edited after audit:{" "}
              {sections
                .filter((s) => s.evidence?.stale)
                .map((s) => s.title)
                .join(", ")}
              . The claims below may no longer match the text — regenerate those sections to
              re-audit.
            </p>
          )}
          {allClaims.length === 0 ? (
            <p className="mt-2 text-sm text-stone-500">Generate sections first (step 6).</p>
          ) : (
            <div className="mt-3 space-y-2">
              {allClaims.map(({ section, claim }, i) => (
                <div key={i} className="rounded-md border border-stone-200 p-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <p className="text-sm text-stone-700">{claim.claim}</p>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${LABEL_META[claim.label].className}`}
                    >
                      {LABEL_META[claim.label].label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-stone-400">
                    {section}
                    {claim.source ? ` · evidence: ${claim.source}` : ""}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 8: compliance */}
      {step === 7 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-serif font-semibold text-stone-900">8 · Journal compliance</h3>
            <button
              onClick={() => run("compliance")}
              disabled={busy !== null || sections.length === 0 || !manuscript.journal_requirements}
              className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {busy === "compliance" ? "Checking…" : "Run compliance check"}
            </button>
          </div>
          {manuscript.compliance && (
            <div className="mt-4">
              <div className="flex items-center gap-4">
                <span className="font-serif text-3xl font-semibold text-stone-900">
                  {manuscript.compliance.score.score}%
                </span>
                <p className="text-xs text-stone-500">
                  {manuscript.compliance.score.met} met · {manuscript.compliance.score.missing} missing ·{" "}
                  {manuscript.compliance.score.unclear} unclear
                  {manuscript.compliance.coverLetterReady ? " · cover letter ready" : ""}
                </p>
              </div>
              <div className="mt-3 space-y-1.5">
                {manuscript.compliance.items.map((item, i) => (
                  <div key={i} className="flex items-start gap-3 text-sm">
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_META[item.status]}`}
                    >
                      {item.status}
                    </span>
                    <p className="text-stone-700">
                      <span className="font-medium">{item.requirement}:</span>{" "}
                      <span className="text-stone-500">{item.detail}</span>
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 9: edit */}
      {step === 8 && (
        <div className="space-y-3">
          {sections.length === 0 && (
            <p className="rounded-lg border border-stone-200 bg-white p-5 text-sm text-stone-500">
              Generate sections first (step 6).
            </p>
          )}
          {sections.map((section) => (
            <div key={section.key} className="rounded-lg border border-stone-200 bg-white p-5">
              <div className="flex items-center justify-between gap-3">
                <h4 className="font-serif font-semibold text-stone-900">{section.title}</h4>
                {editKey === section.key ? (
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        await patch({ sectionKey: section.key, sectionContent: editContent });
                        setEditKey(null);
                      }}
                      disabled={busy !== null}
                      className="rounded-md bg-indigo-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditKey(null)}
                      className="rounded-md border border-stone-300 px-3 py-1.5 text-xs text-stone-700"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      setEditKey(section.key);
                      setEditContent(section.content);
                    }}
                    className="text-xs text-indigo-900 hover:underline"
                  >
                    Edit
                  </button>
                )}
              </div>
              {editKey === section.key ? (
                <textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  rows={14}
                  className="mt-2 w-full rounded-md border border-stone-300 px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-700"
                />
              ) : (
                <div className="mt-2">
                  <Markdown>{section.content}</Markdown>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Step 10: export */}
      {step === 9 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <h3 className="font-serif font-semibold text-stone-900">10 · Export</h3>
          <p className="mt-1 text-xs text-stone-500">
            Exports a DOCX with a source-map appendix. Export is blocked while claims need
            citation or confirmation, unless you confirm you have reviewed them.
          </p>
          {blocking && blocking.length > 0 && (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-medium text-amber-800">
                {blocking.length} unresolved claim{blocking.length === 1 ? "" : "s"}:
              </p>
              <ul className="mt-1.5 space-y-1">
                {blocking.map((b, i) => (
                  <li key={i} className="text-xs text-amber-800">
                    <span className="font-medium">[{b.section}]</span> {b.claim}{" "}
                    <span className="italic">({b.label.replace(/_/g, " ")})</span>
                  </li>
                ))}
              </ul>
              <label className="mt-2 flex items-center gap-2 text-xs text-amber-900">
                <input
                  type="checkbox"
                  checked={confirmExport}
                  onChange={(e) => setConfirmExport(e.target.checked)}
                />
                I have reviewed these claims and take responsibility for the manuscript content.
              </label>
            </div>
          )}
          <div className="mt-4 rounded-md border border-stone-200 p-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-sm font-medium text-stone-800">Cover letter</p>
                <p className="text-xs text-stone-400">
                  Drafted from your manuscript&apos;s own abstract/introduction, with
                  [PLACEHOLDERS] for author details. Included in the export as a separate page.
                </p>
              </div>
              <button
                onClick={() => run("cover_letter")}
                disabled={busy !== null || sections.length === 0}
                className="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-indigo-800 disabled:opacity-50"
              >
                {busy === "cover_letter"
                  ? "Drafting…"
                  : manuscript.cover_letter
                    ? "Regenerate"
                    : "Generate cover letter"}
              </button>
            </div>
            {manuscript.cover_letter && (
              <div className="mt-3 max-h-64 overflow-y-auto border-t border-stone-100 pt-3">
                <Markdown>{manuscript.cover_letter}</Markdown>
              </div>
            )}
          </div>

          <button
            onClick={exportDocx}
            disabled={busy !== null || sections.length === 0}
            className="mt-4 rounded-md bg-indigo-950 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
          >
            {busy === "export" ? "Building DOCX…" : "Export manuscript (DOCX)"}
          </button>
          <p className="mt-3 text-[11px] text-stone-400">
            ScholarLens drafts from your own documents and never guarantees journal acceptance.
            You are the author: verify every statement before submission.
          </p>
        </div>
      )}
    </div>
  );
}
