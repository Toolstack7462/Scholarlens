"use client";

import { useEffect, useRef, useState } from "react";
import type { Citation } from "@/lib/types";
import { Markdown } from "@/components/markdown";
import { CitationList } from "@/components/citation-list";
import { exportToWord } from "@/lib/download";

type Action = "continue" | "paraphrase" | "clarify" | "cite" | "proofread";

const ACTIONS: { key: Action; label: string; needsSelection: boolean; hint: string }[] = [
  {
    key: "continue",
    label: "Continue writing",
    needsSelection: false,
    hint: "Adds 1–2 paragraphs following your draft, citing your library where it can.",
  },
  {
    key: "paraphrase",
    label: "Paraphrase selection",
    needsSelection: true,
    hint: "Rewrites the selected text in formal academic prose without changing claims.",
  },
  {
    key: "clarify",
    label: "Improve clarity",
    needsSelection: true,
    hint: "Tightens the selected text for flow and concision.",
  },
  {
    key: "cite",
    label: "Suggest citations",
    needsSelection: true,
    hint: "Finds passages in your uploaded PDFs that support (or contradict) the selection.",
  },
  {
    key: "proofread",
    label: "Language check",
    needsSelection: false,
    hint: "Copy-editor review of the selection (or whole draft): grammar, tone, consistency, and submission readiness. Never touches your claims or numbers.",
  },
];

export function WritingPanel({
  projectId,
  initialDraft,
}: {
  projectId: string;
  initialDraft: { title: string; content: string };
}) {
  const [title, setTitle] = useState(initialDraft.title);
  const [content, setContent] = useState(initialDraft.content);
  const [saved, setSaved] = useState<"saved" | "dirty" | "saving">("saved");
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    action: Action;
    output: string;
    sources: Citation[];
    selStart: number;
    selEnd: number;
    selText: string;
  } | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  // Debounced autosave.
  useEffect(() => {
    if (saved !== "dirty") return;
    const timer = setTimeout(async () => {
      setSaved("saving");
      try {
        await fetch("/api/drafts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, title, content }),
        });
        setSaved("saved");
      } catch {
        setSaved("dirty");
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [saved, projectId, title, content]);

  function markDirty() {
    setSaved("dirty");
  }

  async function run(action: Action) {
    const el = textarea.current;
    const meta = ACTIONS.find((a) => a.key === action)!;
    const selStart = el?.selectionStart ?? 0;
    const selEnd = el?.selectionEnd ?? 0;
    const selection = content.slice(selStart, selEnd).trim();

    let text: string;
    if (meta.needsSelection) {
      if (!selection) {
        setError(`Select the passage in your draft first, then click "${meta.label}".`);
        return;
      }
      text = selection;
    } else if (action === "proofread") {
      // Checks the selection if there is one, otherwise the whole draft.
      if (!content.trim()) {
        setError("Write or paste some draft text first.");
        return;
      }
      text = selection || content.slice(0, 20000);
    } else {
      if (!content.trim()) {
        setError("Write or paste some draft text first.");
        return;
      }
      text = content.slice(-6000);
    }

    setError(null);
    setBusy(action);
    setResult(null);
    try {
      const res = await fetch("/api/writing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, action, text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Writing action failed");
      setResult({
        action,
        output: data.output,
        sources: data.sources ?? [],
        selStart,
        selEnd,
        selText: content.slice(selStart, selEnd),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Writing action failed");
    } finally {
      setBusy(null);
    }
  }

  function applyResult() {
    if (!result) return;
    if (result.action === "continue") {
      setContent((prev) => `${prev.replace(/\s+$/, "")}\n\n${result.output}`);
    } else {
      // The draft may have changed since the action ran — never blind-splice.
      if (content.slice(result.selStart, result.selEnd) !== result.selText) {
        setError(
          "The draft changed since this result was generated, so the selection can't be replaced safely. Copy the result manually or re-run the action."
        );
        return;
      }
      setContent(
        (prev) => prev.slice(0, result.selStart) + result.output + prev.slice(result.selEnd)
      );
    }
    markDirty();
    setResult(null);
  }

  return (
    <div className="h-full flex flex-col gap-4 lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center gap-3 pb-2">
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              markDirty();
            }}
            placeholder="Draft title (e.g. Chapter 2 — Literature Review)"
            className="flex-1 rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
          <span className="text-xs text-stone-400 shrink-0">
            {content.trim() ? `${content.trim().split(/\s+/).length} words · ` : ""}
            {saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Unsaved"}
          </span>
          <button
            onClick={() =>
              exportToWord(title || "Draft", content).catch((err) => setError(err.message))
            }
            disabled={!content.trim()}
            className="shrink-0 text-xs text-indigo-900 hover:underline disabled:opacity-50"
          >
            Export to Word
          </button>
        </div>
        <textarea
          ref={textarea}
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            markDirty();
          }}
          placeholder="Write or paste your draft here. Select a passage to paraphrase, clarify, or find supporting citations from your library."
          className="flex-1 w-full resize-none rounded-lg border border-stone-200 bg-white p-4 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-700"
        />
      </div>

      <div className="lg:w-80 shrink-0 flex flex-col gap-3 overflow-y-auto">
        <div className="rounded-lg border border-stone-200 bg-white p-4">
          <h3 className="font-serif font-semibold text-stone-900 text-sm">Writing actions</h3>
          <div className="mt-2 space-y-2">
            {ACTIONS.map((a) => (
              <div key={a.key}>
                <button
                  onClick={() => run(a.key)}
                  disabled={busy !== null}
                  className="w-full rounded-md border border-stone-300 px-3 py-2 text-left text-sm font-medium text-stone-800 hover:border-indigo-800 hover:bg-indigo-50/40 disabled:opacity-50"
                >
                  {busy === a.key ? "Working…" : a.label}
                </button>
                <p className="mt-0.5 px-1 text-[11px] text-stone-400 leading-snug">{a.hint}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-stone-400 leading-snug">
            No invented references: citation suggestions come only from PDFs uploaded to this
            project.
          </p>
        </div>

        {error && (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            {error}
          </p>
        )}

        {result && (
          <div className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif font-semibold text-stone-900 text-sm">
                {ACTIONS.find((a) => a.key === result.action)!.label}
              </h3>
              <button
                onClick={() => setResult(null)}
                className="text-xs text-stone-400 hover:text-stone-700"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-2 max-h-72 overflow-y-auto">
              <Markdown>{result.output}</Markdown>
            </div>
            <CitationList citations={result.sources} />
            {result.action !== "cite" && result.action !== "proofread" && (
              <button
                onClick={applyResult}
                className="mt-3 w-full rounded-md bg-indigo-950 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-900"
              >
                {result.action === "continue" ? "Append to draft" : "Replace selection"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
