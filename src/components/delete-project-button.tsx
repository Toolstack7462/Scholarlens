"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DeleteProjectButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <button
      title="Delete project"
      disabled={busy}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!confirm("Delete this project, its documents and chats? This cannot be undone.")) return;
        setBusy(true);
        await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
        router.refresh();
      }}
      className="text-stone-400 hover:text-red-700 text-sm px-1 disabled:opacity-50"
    >
      Delete
    </button>
  );
}
