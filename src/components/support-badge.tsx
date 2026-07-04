const STYLES: Record<string, { label: string; className: string }> = {
  full: {
    label: "Supported by your library",
    className: "bg-green-50 text-green-800 border-green-200",
  },
  partial: {
    label: "Partially supported — verify before citing",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  none: {
    label: "No source support in your library",
    className: "bg-red-50 text-red-800 border-red-200",
  },
  unknown: {
    label: "Support level unverified",
    className: "bg-stone-100 text-stone-600 border-stone-200",
  },
};

export function SupportBadge({ support }: { support?: string | null }) {
  if (!support) return null;
  const style = STYLES[support] ?? STYLES.unknown;
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.className}`}
    >
      {style.label}
    </span>
  );
}
