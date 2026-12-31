import { toDateInput } from "@/lib/format";
import { messages } from "@/lib/messages";
import { itemProgress, type ProgressRollup, type Wbs } from "../schemas/wbs";
import { datesText } from "./gantt-dates";

const W = messages.keyDeliverables.wbs;

/**
 * The plan as plain text for "Copy summary": the project's name, then every item in breakdown
 * order, indented by level, with its progress, YYYY-MM-DD dates and priority. A milestone gives
 * its date instead.
 */
export function ganttSummary(projectName: string, wbs: Wbs, rollup: ProgressRollup): string {
  const progress = itemProgress(wbs, rollup);
  const lines = [projectName];
  for (const id of wbs.order) {
    const { item, code, depth, start, end } = wbs.nodes.get(id)!;
    const name = item.name || messages.keyDeliverables.deliverableFallback(id);
    const facts = item.isMilestone
      ? [W.board.summaryMilestone(toDateInput(start) || W.noDates)]
      : [
          `${Math.round(progress.get(id) ?? 0)}%`,
          datesText(start, end),
          ...(item.priority ? [item.priority] : []),
        ];
    lines.push(`${"  ".repeat(depth - 1)}${code} ${name}: ${facts.join(", ")}`);
  }
  return lines.join("\n");
}
