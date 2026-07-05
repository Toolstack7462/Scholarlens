"use client";

import { useState } from "react";
import Link from "next/link";
import type { ChatMsg, Doc, Project } from "@/lib/types";
import { LibraryPanel } from "@/components/library-panel";
import { ChatPanel } from "@/components/chat-panel";
import { ToolsPanel } from "@/components/tools-panel";
import { ClaimCheckPanel } from "@/components/claim-check-panel";
import { MatrixPanel } from "@/components/matrix-panel";
import { WritingPanel } from "@/components/writing-panel";
import { SignOutButton } from "@/components/sign-out-button";

type Tab = "docs" | "general" | "claims" | "matrix" | "writing" | "tools";

const TABS: { key: Tab; label: string }[] = [
  { key: "docs", label: "Document Chat" },
  { key: "general", label: "General Chat" },
  { key: "claims", label: "Claim Verifier" },
  { key: "matrix", label: "Lit Matrix" },
  { key: "writing", label: "Writing" },
  { key: "tools", label: "Tools" },
];

export function Workspace({
  project,
  initialDocuments,
  initialMessages,
  initialDraft,
}: {
  project: Project;
  initialDocuments: Doc[];
  initialMessages: { docs: ChatMsg[]; general: ChatMsg[] };
  initialDraft: { title: string; content: string };
}) {
  const [documents, setDocuments] = useState<Doc[]>(initialDocuments);
  const [tab, setTab] = useState<Tab>("docs");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [projectInfo, setProjectInfo] = useState({
    title: project.title,
    research_question: project.research_question,
  });
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(project.title);
  const [editQuestion, setEditQuestion] = useState(project.research_question ?? "");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveProjectEdit(e: React.FormEvent) {
    e.preventDefault();
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: editTitle, researchQuestion: editQuestion }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      setProjectInfo({
        title: data.project.title,
        research_question: data.project.research_question,
      });
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col h-screen">
      <header className="border-b border-stone-200 bg-white shrink-0">
        <div className="px-6 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <Link
              href="/dashboard"
              className="text-xs text-stone-500 hover:text-indigo-900"
            >
              ← Projects
            </Link>
            {editing ? (
              <form onSubmit={saveProjectEdit} className="mt-1 flex gap-2 flex-wrap items-center">
                <input
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="rounded-md border border-stone-300 px-2 py-1 text-sm font-medium min-w-56"
                />
                <input
                  value={editQuestion}
                  onChange={(e) => setEditQuestion(e.target.value)}
                  placeholder="Research question (optional)"
                  className="rounded-md border border-stone-300 px-2 py-1 text-xs min-w-64 flex-1"
                />
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-md bg-indigo-950 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="text-xs text-stone-500"
                >
                  Cancel
                </button>
                {editError && <span className="text-xs text-red-700">{editError}</span>}
              </form>
            ) : (
              <>
                <h1 className="font-serif text-lg font-semibold text-stone-900 truncate">
                  {projectInfo.title}{" "}
                  <button
                    onClick={() => {
                      setEditTitle(projectInfo.title);
                      setEditQuestion(projectInfo.research_question ?? "");
                      setEditing(true);
                    }}
                    className="align-middle text-xs font-sans font-normal text-stone-400 hover:text-indigo-900"
                  >
                    Edit
                  </button>
                </h1>
                {projectInfo.research_question && (
                  <p className="text-xs text-stone-500 truncate">
                    {projectInfo.research_question}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <Link
              href={`/projects/${project.id}/manuscript`}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
            >
              Manuscript Studio
            </Link>
            <span className="text-sm font-medium tracking-widest uppercase text-indigo-900 hidden sm:block">
              ScholarLens
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        <aside className="w-72 shrink-0 border-r border-stone-200 bg-stone-50/60 p-4 hidden md:block">
          <LibraryPanel
            projectId={project.id}
            documents={documents}
            onChange={setDocuments}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
          />
        </aside>

        <main className="flex-1 flex flex-col min-w-0 px-6 py-4">
          <div className="flex gap-1 border-b border-stone-200 mb-4 shrink-0 overflow-x-auto">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                  tab === t.key
                    ? "border-indigo-900 text-indigo-950"
                    : "border-transparent text-stone-500 hover:text-stone-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0">
            {tab === "docs" && (
              <ChatPanel
                projectId={project.id}
                mode="docs"
                initialMessages={initialMessages.docs}
                placeholder="Ask about your uploaded documents…"
                scopedDocIds={Array.from(selectedIds)}
              />
            )}
            {tab === "general" && (
              <ChatPanel
                projectId={project.id}
                mode="general"
                initialMessages={initialMessages.general}
                placeholder="Ask a general research question…"
              />
            )}
            {tab === "claims" && <ClaimCheckPanel projectId={project.id} />}
            {tab === "matrix" && (
              <MatrixPanel projectId={project.id} documents={documents} />
            )}
            {tab === "writing" && (
              <WritingPanel projectId={project.id} initialDraft={initialDraft} />
            )}
            {tab === "tools" && <ToolsPanel projectId={project.id} />}
          </div>
        </main>
      </div>
    </div>
  );
}
