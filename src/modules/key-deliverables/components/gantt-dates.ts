import { toDateInput } from "@/lib/format";
import { keyDeliverables } from "@/lib/messages/wbs";

const C = keyDeliverables.wbs.card;

export function datesText(start: Date | null, end: Date | null): string {
  const from = toDateInput(start);
  const to = toDateInput(end);
  if (from && to) return from === to ? from : `${from} – ${to}`;
  if (from) return C.startsOn(from);
  return to ? C.dueOn(to) : C.noDates;
}
