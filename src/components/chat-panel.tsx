"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMsg } from "@/lib/types";
import { Markdown } from "@/components/markdown";
import { SupportBadge } from "@/components/support-badge";
import { CitationList } from "@/components/citation-list";
import { exportToWord } from "@/lib/download";

export function ChatPanel({
  projectId,
  mode,
  initialMessages,
  placeholder,
  scopedDocIds,
}: {
  projectId: string;
  mode: "docs" | "general";
  initialMessages: ChatMsg[];
  placeholder: string;
  scopedDocIds?: string[];
}) {
  const [messages, setMessages] = useState<ChatMsg[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, sending]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    setError(null);
    setInput("");
    setSending(true);
    setMessages((m) => [
      ...m,
      { id: `local-${m.length}`, role: "user", content: text },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          mode,
          message: text,
          documentIds:
            mode === "docs" && scopedDocIds && scopedDocIds.length > 0
              ? scopedDocIds
              : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setMessages((m) => [
        ...m,
        {
          id: data.message.id ?? `local-${m.length}`,
          role: "assistant",
          content: data.message.content,
          citations: data.message.citations,
          support: data.message.support,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSending(false);
    }
  }

  async function clearConversation() {
    if (!confirm("Clear this conversation? This cannot be undone.")) return;
    const res = await fetch(`/api/chat?projectId=${projectId}&mode=${mode}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Clear failed");
      return;
    }
    setMessages([]);
    setError(null);
  }

  return (
    <div className="flex flex-col h-full">
      {(messages.length > 0 || (mode === "docs" && scopedDocIds && scopedDocIds.length > 0)) && (
        <div className="flex items-center justify-between gap-3 pb-2 shrink-0">
          <span className="text-[11px] text-stone-400">
            {mode === "docs" && scopedDocIds && scopedDocIds.length > 0
              ? `Searching ${scopedDocIds.length} selected document${scopedDocIds.length === 1 ? "" : "s"} only`
              : ""}
          </span>
          {messages.length > 0 && (
            <button
              onClick={clearConversation}
              className="text-[11px] text-stone-400 hover:text-red-700"
            >
              Clear conversation
            </button>
          )}
        </div>
      )}
      <div className="flex-1 overflow-y-auto space-y-4 pb-4">
        {messages.length === 0 && (
          <div className="rounded-lg border border-dashed border-stone-300 bg-white/60 p-6 text-sm text-stone-600">
            {mode === "docs" ? (
              <>
                Ask anything about your uploaded PDFs — e.g.{" "}
                <em>&ldquo;What methods do these studies use to measure X?&rdquo;</em>{" "}
                Answers cite the exact document and page, and flag when your
                library doesn&apos;t support a claim.
              </>
            ) : (
              <>
                General research help: planning, writing, study design,
                statistics concepts. This mode never fabricates references — for
                cited answers, use Document Chat with uploaded PDFs.
              </>
            )}
          </div>
        )}

        {messages.map((msg) =>
          msg.role === "user" ? (
            <div key={msg.id} className="flex justify-end">
              <div className="max-w-[80%] rounded-lg bg-indigo-950 text-white px-4 py-2.5 text-sm whitespace-pre-wrap">
                {msg.content}
              </div>
            </div>
          ) : (
            <div
              key={msg.id}
              className="max-w-[95%] rounded-lg border border-stone-200 bg-white px-4 py-3"
            >
              <Markdown>{msg.content}</Markdown>
              <div className="mt-2 flex items-center gap-3 flex-wrap">
                <SupportBadge support={msg.support} />
                <button
                  onClick={() =>
                    exportToWord(
                      "ScholarLens answer",
                      msg.content,
                      msg.citations ?? []
                    ).catch((err) => setError(err.message))
                  }
                  className="text-xs text-indigo-900 hover:underline"
                >
                  Export to Word
                </button>
              </div>
              <CitationList citations={msg.citations} />
            </div>
          )
        )}

        {sending && (
          <div className="max-w-[95%] rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm text-stone-500">
            {mode === "docs"
              ? "Searching your library and composing a cited answer…"
              : "Thinking…"}
          </div>
        )}
        {error && (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            {error}
          </p>
        )}
        <div ref={bottom} />
      </div>

      <form onSubmit={send} className="flex gap-2 border-t border-stone-200 pt-3">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-stone-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="rounded-md bg-indigo-950 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
