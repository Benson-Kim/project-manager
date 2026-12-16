import { list as listMessages } from "@/lib/messages/common";
import type { HeaderSort } from "./sorting";

/** What a sort button does, in words: its accessible name and tooltip. */
export function sortLabel(header: string, state: HeaderSort): string {
  if (state.active === "asc") return listMessages.sortedAscending(header);
  if (state.active === "desc") return listMessages.sortedDescending(header);
  return listMessages.sortBy(header);
}

export function SortArrows({ state }: { state: HeaderSort }) {
  return (
    <svg viewBox="0 0 8 16" className="h-4 w-2" aria-hidden="true">
      <path
        d="M4 2.5 7 7H1z"
        className={state.active === "asc" ? "fill-accent" : "fill-current opacity-30"}
      />
      <path
        d="M4 13.5 1 9h6z"
        className={state.active === "desc" ? "fill-accent" : "fill-current opacity-30"}
      />
    </svg>
  );
}
