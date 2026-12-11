import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import type { GovernanceReport } from "../schemas/report";

const R = messages.governance.reports;

/**
 * Everything a reader might remember a report by, as one lower-case text: its title, kind (both
 * the name and the code), number, version, draft or final, dates, the people on it, its stage,
 * its work packages and the register entry it answers.
 */
function searchTextOf(report: GovernanceReport): string {
  const dates = [report.reportDate, report.periodStart, report.periodEnd]
    .filter((d): d is string => d !== null)
    .flatMap((d) => [d, formatDate(d)]);
  return [
    report.title,
    report.reportType,
    R.types[report.reportType],
    report.documentNumber,
    report.versionLabel,
    report.releaseState === "Draft" ? R.draft : R.final,
    report.authorName,
    report.ownerName,
    report.clientName,
    report.stageName,
    report.riskIssueDescription,
    ...report.workPackages.map((wp) => wp.name),
    ...dates,
  ]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" \u0000 ")
    .toLocaleLowerCase();
}

/**
 * Whether a report answers a keyword search: every word typed must turn up somewhere in it, in
 * any field and any order, so "kubernetes final" finds the final reports of that project.
 */
export function reportMatches(report: GovernanceReport, query: string): boolean {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = searchTextOf(report);
  return words.every((word) => text.includes(word));
}
