"use client";

import { useState } from "react";
import { exportToWord } from "@/lib/download";

type Stance = "supports" | "contradicts" | "mixed" | "not_addressed";

type ClaimResult = {
  documentId: string;
  filename: string;
  stance: Stance;
  confidence: "high" | "medium" | "low" | null;
  quote: string;
  page: number | null;
  reason: string;
};

type Meter = {
  supports: number;
  contradicts: number;
  mixed: number;
  not_addressed: number;
  total: number;
};

const STANCE_META: Record<Stance, { label: string; badge: string; bar: string }> = {
  supports: {
    label: "Supports",
    badge: "bg-green-50 text-green-800 border-green-200",
    bar: "bg-green-600",
  },
  contradicts: {
    label: "Contradicts",
    badge: "bg-red-50 text-red-800 border-red-200",
    bar: "bg-red-600",
  },
  mixed: {
    label: "Mixed evidence",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    bar: "bg-amber-500",
  },
  not_addressed: {
    label: "Not addressed",
    badge: "bg-stone-100 text-stone-600 border-stone-200",
    bar: "bg-stone-300",
  },
};

const ORDER: Stance[] = ["supports", "mixed", "contradicts", "not_addressed"];

export function ClaimCheckPanel({ projectId }: { projectId: string }) {
  const [claim, setClaim] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    claim: string;
    meter: Meter;
    results: ClaimResult[];
  } | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/claim-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, claim }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Claim check failed");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Claim check failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto space-y-5">
      <div className="rounded-lg border border-stone-200 bg-white p-5">
        <h3 className="font-serif font-semibold text-stone-900">Claim Verifier</h3>
        <p className="mt-1 text-xs text-stone-500">
          State a claim; every paper in your library is classified as supporting,
          contradicting, mixed, or not addressing it — with verbatim quotes and pages.
          Judged only from your uploaded PDFs.
        </p>
        <form onSubmit={run} className="mt-3 space-y-3">
          <textarea
            required
            minLength={10}
            rows={2}
            value={claim}
            onChange={(e) => setClaim(e.target.value)}
            placeholder='e.g. "Remote patient monitoring reduces hospital readmissions in heart-failure patients."'
            className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-indigo-950 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
          >
            {busy ? "Auditing your library…" : "Verify claim"}
          </button>
        </form>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </div>

      {result && (
        <>
          <div className="rounded-lg border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-serif font-semibold text-stone-900">Evidence meter</h3>
              <button
                onClick={() => {
                  const md = [
                    `**Claim:** ${result.claim}`,
                    "",
                    `**Verdict across ${result.meter.total} library documents:** ${result.meter.supports} support, ${result.meter.contradicts} contradict, ${result.meter.mixed} mixed, ${result.meter.not_addressed} not addressed.`,
                    "",
                    ...result.results.map((r) =>
                      [
                        `## ${r.filename}`,
                        `**Stance:** ${STANCE_META[r.stance].label}${r.confidence ? ` (${r.confidence} confidence)` : ""}`,
                        r.quote ? `> "${r.quote}"${r.page ? ` — p. ${r.page}` : ""}` : "",
                        r.reason,
                      ]
                        .filter(Boolean)
                        .join("\n\n")
                    ),
                  ].join("\n");
                  exportToWord("Claim verification report", md).catch((err) =>
                    setError(err.message)
                  );
                }}
                className="text-xs text-indigo-900 hover:underline"
              >
                Export report
              </button>
            </div>
            <p className="mt-1 text-sm text-stone-600 italic">&ldquo;{result.claim}&rdquo;</p>
            <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-stone-100">
              {ORDER.map((stance) => {
                const n = result.meter[stance];
                if (!n) return null;
                return (
                  <div
                    key={stance}
                    className={STANCE_META[stance].bar}
                    style={{ width: `${(n / result.meter.total) * 100}%` }}
                    title={`${STANCE_META[stance].label}: ${n}`}
                  />
                );
              })}
            </div>
            <div className="mt-2 flex gap-4 flex-wrap text-xs text-stone-600">
              {ORDER.map((stance) => (
                <span key={stance} className="flex items-center gap-1.5">
                  <span className={`inline-block h-2.5 w-2.5 rounded-full ${STANCE_META[stance].bar}`} />
                  {STANCE_META[stance].label}: {result.meter[stance]}
                </span>
              ))}
            </div>
            <p className="mt-3 text-sm text-stone-600">
              Of the {result.meter.total} document{result.meter.total === 1 ? "" : "s"} in your
              library, {result.meter.supports} support{result.meter.supports === 1 ? "s" : ""} the
              claim, {result.meter.contradicts} contradict{result.meter.contradicts === 1 ? "s" : ""}{" "}
              it, {result.meter.mixed} show{result.meter.mixed === 1 ? "s" : ""} mixed evidence, and{" "}
              {result.meter.not_addressed} do{result.meter.not_addressed === 1 ? "es" : ""} not
              address it.
            </p>
            <p className="mt-1 text-xs text-stone-400">
              This reflects only your project library — it is not a survey of the wider literature.
            </p>
          </div>

          <div className="space-y-3">
            {[...result.results]
              .sort((a, b) => ORDER.indexOf(a.stance) - ORDER.indexOf(b.stance))
              .map((r) => (
                <div
                  key={r.documentId}
                  className="rounded-lg border border-stone-200 bg-white p-4"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <p className="text-sm font-medium text-stone-800 break-all">{r.filename}</p>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {r.confidence && (
                        <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-500">
                          {r.confidence} confidence
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${STANCE_META[r.stance].badge}`}
                      >
                        {STANCE_META[r.stance].label}
                      </span>
                    </span>
                  </div>
                  {r.quote && (
                    <blockquote className="mt-2 border-l-2 border-stone-200 pl-3 text-sm text-stone-600 italic">
                      &ldquo;{r.quote}&rdquo;
                      {r.page ? <span className="not-italic text-stone-400"> — p. {r.page}</span> : null}
                    </blockquote>
                  )}
                  {r.reason && <p className="mt-1.5 text-xs text-stone-500">{r.reason}</p>}
                </div>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
