import type { SearchKind } from "../schemas/search";

const GLYPHS: Record<SearchKind, React.ReactNode> = {
  keyword: <path d="M4 12h16M12 4v16M7 7l10 10M17 7 7 17" />,
  stakeholder: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c1-4 4-6 7-6s6 2 7 6" />
    </>
  ),
  supplier: <path d="M3 9h18l-2-5H5zM4 9v11h16V9M9 20v-6h6v6" />,
  project: (
    <path d="M3 7.5h18M5 4h5l2 2h7a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
  ),
  "key-deliverable": <path d="M12 3 21 8v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8" />,
  requirement: <path d="M6 3h9l3 3v15H6zM9 10h6M9 14h6M9 18h4" />,
  "risk-issue": <path d="M12 4 21 20H3zM12 10v4M12 17v.5" />,
  decision: <path d="M12 3v6M12 9l-6 6M12 9l6 6M4 15h4v5H4zM16 15h4v5h-4z" />,
  meeting: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  note: <path d="M6 3h10l3 3v15H6zM9 9h7M9 13h7M9 17h4" />,
  "note-tab": <path d="M4 7h6l2-3h8v16H4zM4 11h16" />,
  board: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </>
  ),
  "board-card": (
    <>
      <rect x="5" y="6" width="14" height="12" rx="2" />
      <path d="M8 10h8M8 14h5" />
    </>
  ),
  "todo-item": <path d="M4 4h16v16H4zM8 12l3 3 5-6" />,
  "daily-activity": <path d="M5 4v16M5 6h11l-2 3 2 3H5M5 20h14" />,
  "assumption-constraint": <path d="M12 3a6 6 0 0 1 3 11v3H9v-3a6 6 0 0 1 3-11ZM9 20h6" />,
  objective: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="0.5" />
    </>
  ),
  checklist: <path d="m5 7 1.5 1.5L9 6M12 7h7M5 13l1.5 1.5L9 12M12 13h7M5 19h4M12 19h7" />,
};

/** One small outline glyph per kind of search hit; decorative, the kind's name is in its group heading. */
export function SearchKindIcon({ kind, className }: { kind: SearchKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      data-search-kind={kind}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {GLYPHS[kind]}
    </svg>
  );
}
