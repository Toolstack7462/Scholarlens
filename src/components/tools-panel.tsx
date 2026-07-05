"use client";

import { useEffect, useState } from "react";
import type { Citation } from "@/lib/types";
import { Markdown } from "@/components/markdown";
import { SupportBadge } from "@/components/support-badge";
import { CitationList } from "@/components/citation-list";
import { exportToWord } from "@/lib/download";

type ToolKey =
  | "gap_finder"
  | "abstract_improver"
  | "methodology"
  | "outline"
  | "feedback"
  | "lit_review";

const TOOLS: {
  key: ToolKey;
  name: string;
  description: string;
  inputLabel: string;
  placeholder: string;
  rows: number;
}[] = [
  {
    key: "lit_review",
    name: "Literature Review Synthesizer",
    description:
      "Synthesizes a themed mini literature review from your uploaded papers — agreements, contradictions, and honest coverage gaps, every claim cited.",
    inputLabel: "Topic (optional — defaults to your project's research question)",
    placeholder: "e.g. effectiveness of telemedicine for chronic disease management",
    rows: 2,
  },
  {
    key: "gap_finder",
    name: "Research Gap Finder",
    description:
      "Finds gaps, admitted limitations and contradictions in your uploaded literature — each labelled evidence vs inference, with citations.",
    inputLabel: "Research focus (optional — defaults to your project's research question)",
    placeholder: "e.g. adoption barriers of telemedicine in rural primary care",
    rows: 2,
  },
  {
    key: "abstract_improver",
    name: "Abstract Improver",
    description:
      "Journal-editor critique and rewrite of your draft abstract. Never adds results or citations you didn't state.",
    inputLabel: "Paste your draft abstract",
    placeholder: "Paste the full draft abstract here…",
    rows: 8,
  },
  {
    key: "methodology",
    name: "Methodology Advisor",
    description:
      "Suggests a research design with honest trade-offs, grounded in your library where possible.",
    inputLabel: "Your research question and constraints",
    placeholder:
      "e.g. RQ: Does X affect Y in Z? Constraints: ~6 months, access to one hospital, no funding for lab assays.",
    rows: 4,
  },
  {
    key: "outline",
    name: "Outline Generator",
    description:
      "Chapter-by-chapter outline for a thesis, review article, or proposal — with what each section must accomplish and common pitfalls.",
    inputLabel: "Document type, topic, and any constraints",
    placeholder:
      "e.g. Masters thesis (~20,000 words) on the adoption of telemedicine in rural primary care, mixed-methods study.",
    rows: 3,
  },
  {
    key: "feedback",
    name: "Draft Feedback",
    description:
      "Supervisor-style review of a draft section: argumentation gaps, overclaiming, structure, clarity — with the single highest-priority fix.",
    inputLabel: "Paste a draft section (a few paragraphs minimum)",
    placeholder: "Paste the draft section you want reviewed…",
    rows: 8,
  },
];

export function ToolsPanel({ projectId }: { projectId: string }) {
  const [active, setActive] = useState<ToolKey>("gap_finder");
  const [inputs, setInputs] = useState<Record<ToolKey, string>>({
    gap_finder: "",
    abstract_improver: "",
    methodology: "",
    outline: "",
    feedback: "",
    lit_review: "",
  });
  const [result, setResult] = useState<{
    tool: ToolKey;
    output: string;
    support: string | null;
    sources: Citation[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    { id: string; tool: ToolKey; input: string; output: string; sources: Citation[] | null; created_at: string }[]
  >([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/tools?projectId=${projectId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.runs) setHistory(data.runs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const tool = TOOLS.find((t) => t.key === active)!;

  async function run() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          tool: active,
          input: inputs[active],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Tool failed");
      setResult({
        tool: active,
        output: data.output,
        support: data.support,
        sources: data.sources ?? [],
      });
      setHistory((prev) =>
        [
          {
            id: `local-${prev.length}`,
            tool: active,
            input: inputs[active],
            output: data.output,
            sources: data.sources ?? [],
            created_at: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 10)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tool failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {TOOLS.map((t) => (
          <button
            key={t.key}
            onClick={() => {
              setActive(t.key);
              setError(null);
            }}
            className={`rounded-lg border p-4 text-left transition-colors ${
              active === t.key
                ? "border-indigo-900 bg-indigo-50/60"
                : "border-stone-200 bg-white hover:border-stone-300"
            }`}
          >
            <h3 className="font-serif font-semibold text-stone-900 text-sm">
              {t.name}
            </h3>
            <p className="mt-1 text-xs text-stone-600 leading-relaxed">
              {t.description}
            </p>
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-stone-200 bg-white p-5">
        <label className="block">
          <span className="text-sm font-medium text-stone-700">
            {tool.inputLabel}
          </span>
          <textarea
            value={inputs[active]}
            onChange={(e) =>
              setInputs((prev) => ({ ...prev, [active]: e.target.value }))
            }
            rows={tool.rows}
            placeholder={tool.placeholder}
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
        </label>
        <button
          onClick={run}
          disabled={busy}
          className="mt-3 rounded-md bg-indigo-950 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
        >
          {busy ? "Working…" : `Run ${tool.name}`}
        </button>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </div>

      {result && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-serif font-semibold text-stone-900">
              {TOOLS.find((t) => t.key === result.tool)!.name} — result
            </h3>
            <div className="flex items-center gap-3">
              <SupportBadge support={result.support} />
              <button
                onClick={() =>
                  exportToWord(
                    TOOLS.find((t) => t.key === result.tool)!.name,
                    result.output,
                    result.sources
                  ).catch((err) => setError(err.message))
                }
                className="text-xs text-indigo-900 hover:underline"
              >
                Export to Word
              </button>
            </div>
          </div>
          <div className="mt-3">
            <Markdown>{result.output}</Markdown>
          </div>
          <CitationList citations={result.sources} />
        </div>
      )}

      {history.length > 0 && (
        <div className="rounded-lg border border-stone-200 bg-white p-5">
          <h3 className="font-serif font-semibold text-stone-900 text-sm">Recent runs</h3>
          <div className="mt-2 divide-y divide-stone-100">
            {history.map((run) => {
              const meta = TOOLS.find((t) => t.key === run.tool);
              if (!meta) return null;
              return (
                <button
                  key={run.id}
                  onClick={() =>
                    setResult({
                      tool: run.tool,
                      output: run.output,
                      support: null,
                      sources: run.sources ?? [],
                    })
                  }
                  className="w-full py-2 text-left hover:bg-stone-50 px-1 rounded"
                >
                  <p className="text-sm text-stone-700">
                    <span className="font-medium">{meta.name}</span>
                    {run.input && (
                      <span className="text-stone-400"> — {run.input.slice(0, 80)}</span>
                    )}
                  </p>
                  <p className="text-[11px] text-stone-400">
                    {new Date(run.created_at).toLocaleString()}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
