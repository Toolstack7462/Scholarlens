import type { Citation } from "@/lib/types";

export function CitationList({ citations }: { citations?: Citation[] | null }) {
  if (!citations || citations.length === 0) return null;
  return (
    <div className="mt-2 border-t border-stone-100 pt-2 space-y-0.5">
      {citations.map((c) => (
        <p key={c.ref} className="text-xs text-stone-500">
          <span className="font-medium text-stone-600">[{c.ref}]</span>{" "}
          {c.filename},{" "}
          {c.pageTo !== c.pageFrom
            ? `pp. ${c.pageFrom}–${c.pageTo}`
            : `p. ${c.pageFrom}`}
        </p>
      ))}
    </div>
  );
}
