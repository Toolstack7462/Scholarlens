"use client";

import { useEffect, useState } from "react";
import type { Doc } from "@/lib/types";

const COLUMNS = [
  { key: "title", label: "Title / Year" },
  { key: "objective", label: "Objective" },
  { key: "methods", label: "Methods" },
  { key: "sample", label: "Sample" },
  { key: "findings", label: "Key findings" },
  { key: "limitations", label: "Limitations" },
] as const;

type RowData = Record<string, string>;

export function MatrixPanel({
  projectId,
  documents,
}: {
  projectId: string;
  documents: Doc[];
}) {
  const [rows, setRows] = useState<Map<string, RowData>>(new Map());
  const [working, setWorking] = useState<string | null>(null); // documentId or "all"
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);

  const readyDocs = documents.filter((d) => d.status === "ready");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/matrix?projectId=${projectId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.rows) {
          setRows(
            new Map(
              (data.rows as { document_id: string; data: RowData }[]).map((r) => [
                r.document_id,
                r.data,
              ])
            )
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function generate(documentId: string): Promise<boolean> {
    const res = await fetch("/api/matrix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, documentId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Generation failed");
    setRows((prev) => new Map(prev).set(documentId, data.data));
    return true;
  }

  async function generateOne(documentId: string) {
    setError(null);
    setWorking(documentId);
    try {
      await generate(documentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setWorking(null);
    }
  }

  async function generateMissing() {
    setError(null);
    setWorking("all");
    const missing = readyDocs.filter((d) => !rows.has(d.id));
    try {
      for (let i = 0; i < missing.length; i++) {
        setProgress(`${i + 1}/${missing.length}`);
        await generate(missing[i].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setWorking(null);
      setProgress("");
    }
  }

  function exportCsv() {
    const esc = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
    const header = ["Document", "Year", ...COLUMNS.slice(1).map((c) => c.label), "Summary"];
    const lines = [header.map(esc).join(",")];
    for (const doc of readyDocs) {
      const row = rows.get(doc.id);
      if (!row) continue;
      lines.push(
        [
          row.title !== "Not stated" ? row.title : doc.filename,
          row.year ?? "",
          ...COLUMNS.slice(1).map((c) => row[c.key] ?? ""),
          row.summary ?? "",
        ]
          .map(esc)
          .join(",")
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "literature-matrix.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const doneCount = readyDocs.filter((d) => rows.has(d.id)).length;

  return (
    <div className="h-full overflow-y-auto space-y-4">
      <div className="rounded-lg border border-stone-200 bg-white p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="font-serif font-semibold text-stone-900">Literature Matrix</h3>
            <p className="mt-1 text-xs text-stone-500">
              A structured comparison of every paper — objective, methods, sample, findings,
              limitations — extracted only from the PDFs themselves. {doneCount}/{readyDocs.length}{" "}
              extracted.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={generateMissing}
              disabled={working !== null || readyDocs.length === 0 || doneCount === readyDocs.length}
              className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {working === "all" ? `Extracting ${progress}…` : "Extract missing rows"}
            </button>
            <button
              onClick={exportCsv}
              disabled={doneCount === 0}
              className="rounded-md border border-stone-300 px-4 py-2 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-50"
            >
              Export CSV
            </button>
          </div>
        </div>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        {readyDocs.length === 0 && (
          <p className="mt-3 text-sm text-stone-500">
            Upload PDFs first — the matrix is built from your library.
          </p>
        )}
      </div>

      {readyDocs.length > 0 && (
        <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="border-b border-stone-200 bg-stone-50">
                <th className="px-3 py-2 text-left font-semibold text-stone-700 w-44">Paper</th>
                {COLUMNS.map((c) => (
                  <th key={c.key} className="px-3 py-2 text-left font-semibold text-stone-700">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {readyDocs.map((doc) => {
                const row = rows.get(doc.id);
                return (
                  <tr key={doc.id} className="border-b border-stone-100 align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-stone-800 break-all text-xs">{doc.filename}</p>
                      <button
                        onClick={() => generateOne(doc.id)}
                        disabled={working !== null}
                        className="mt-1.5 text-xs text-indigo-900 hover:underline disabled:opacity-50"
                      >
                        {working === doc.id ? "Extracting…" : row ? "Re-extract" : "Extract"}
                      </button>
                    </td>
                    {row ? (
                      <>
                        <td className="px-3 py-2.5 text-stone-700 text-xs leading-relaxed">
                          {row.title}
                          {row.year && row.year !== "Not stated" && (
                            <span className="text-stone-400"> ({row.year})</span>
                          )}
                        </td>
                        {COLUMNS.slice(1).map((c) => (
                          <td key={c.key} className="px-3 py-2.5 text-stone-600 text-xs leading-relaxed">
                            {row[c.key]}
                          </td>
                        ))}
                      </>
                    ) : (
                      <td colSpan={COLUMNS.length} className="px-3 py-2.5 text-stone-400 text-xs italic">
                        Not extracted yet
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
