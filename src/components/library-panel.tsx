"use client";

import { useRef, useState } from "react";
import type { Doc } from "@/lib/types";

const STATUS_STYLES: Record<Doc["status"], string> = {
  ready: "bg-green-50 text-green-800 border-green-200",
  processing: "bg-amber-50 text-amber-800 border-amber-200",
  error: "bg-red-50 text-red-800 border-red-200",
};

export function LibraryPanel({
  projectId,
  documents,
  onChange,
  selectedIds,
  onToggleSelect,
}: {
  projectId: string;
  documents: Doc[];
  onChange: React.Dispatch<React.SetStateAction<Doc[]>>;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);

    for (const file of Array.from(files)) {
      setUploading(file.name);
      try {
        const form = new FormData();
        form.append("file", file);
        form.append("projectId", projectId);
        const res = await fetch("/api/documents", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Upload failed");
        onChange((prev) => [data.document, ...prev]);
      } catch (err) {
        setError(
          `${file.name}: ${err instanceof Error ? err.message : "Upload failed"}`
        );
      }
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function retry(id: string) {
    setError(null);
    setRetrying(id);
    try {
      const res = await fetch(`/api/documents/${id}/reprocess`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Retry failed");
      onChange((prev) => prev.map((d) => (d.id === id ? data.document : d)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
      onChange((prev) =>
        prev.map((d) => (d.id === id ? { ...d, status: "error" as const } : d))
      );
    } finally {
      setRetrying(null);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this document and its indexed text?")) return;
    const res = await fetch(`/api/documents/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Delete failed");
      return;
    }
    onChange((prev) => prev.filter((d) => d.id !== id));
  }

  return (
    <div className="flex flex-col h-full">
      <div className="pb-3 border-b border-stone-200">
        <h2 className="font-serif font-semibold text-stone-900">Library</h2>
        <p className="mt-0.5 text-xs text-stone-500">
          PDF or DOCX. Answers cite these documents.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept="application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          hidden
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          onClick={() => fileInput.current?.click()}
          disabled={uploading !== null}
          className="mt-3 w-full rounded-md bg-indigo-950 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
        >
          {uploading ? `Processing ${uploading}…` : "Upload documents"}
        </button>
        {uploading && (
          <p className="mt-2 text-xs text-stone-500">
            Extracting text and building the search index — this can take a
            minute for long papers.
          </p>
        )}
        {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      </div>

      <div className="flex-1 overflow-y-auto py-3 space-y-2">
        {documents.length === 0 && (
          <p className="text-sm text-stone-500">
            No documents yet. Upload the papers you are reviewing.
          </p>
        )}
        {documents.some((d) => d.status === "ready") && (
          <p className="text-[11px] text-stone-400">
            Tick documents to restrict Document Chat to them; untick all to search the whole
            library.
          </p>
        )}
        {documents.map((doc) => (
          <div
            key={doc.id}
            className="rounded-md border border-stone-200 bg-white p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                {doc.status === "ready" && (
                  <input
                    type="checkbox"
                    checked={selectedIds.has(doc.id)}
                    onChange={() => onToggleSelect(doc.id)}
                    className="mt-0.5 shrink-0"
                    title="Include in Document Chat scope"
                  />
                )}
                <span className="text-sm font-medium text-stone-800 break-all">
                  {doc.filename}
                </span>
              </label>
              <button
                onClick={() => remove(doc.id)}
                title="Remove document"
                className="text-stone-400 hover:text-red-700 text-xs shrink-0"
              >
                Remove
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[doc.status]}`}
              >
                {retrying === doc.id ? "processing" : doc.status}
              </span>
              {doc.status === "ready" && (
                <span className="text-[11px] text-stone-400">
                  {doc.page_count} pages · {doc.chunk_count} passages
                </span>
              )}
              {doc.status === "error" && (
                <button
                  onClick={() => retry(doc.id)}
                  disabled={retrying !== null}
                  className="text-[11px] font-medium text-indigo-900 hover:underline disabled:opacity-50"
                >
                  {retrying === doc.id ? "Retrying…" : "Retry"}
                </button>
              )}
            </div>
            {doc.status === "error" && doc.error_message && (
              <p className="mt-1 text-xs text-red-700">{doc.error_message}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
