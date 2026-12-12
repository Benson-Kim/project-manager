import { messages } from "@/lib/messages";

const T = messages.governance.portfolioHub.tabs;

/** The /reports views, in order; the key is the `?tab=` value, so each view has its own link. */
export const REPORT_TABS = [
  { key: "health", label: T.portfolioHealth },
  { key: "reports", label: T.reports },
  { key: "capacity", label: T.resourceWorkload },
  { key: "stages", label: T.stageTolerance },
  { key: "approvals", label: T.approvalsLessons },
] as const;

export type ReportTab = (typeof REPORT_TABS)[number]["key"];

export function parseReportTab(raw: string | string[] | undefined): ReportTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return REPORT_TABS.find((t) => t.key === value)?.key ?? "health";
}

export function reportTabHref(tab: ReportTab): string {
  return tab === "health" ? "/reports" : `/reports?tab=${tab}`;
}
