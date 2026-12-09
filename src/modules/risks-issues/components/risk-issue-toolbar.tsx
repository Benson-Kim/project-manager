"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Toolbar } from "@/components/ui/toolbar";
import { messages } from "@/lib/messages";

/**
 * Risks & issues toolbar: search + category, status, issue type and severity
 * filters (managed lists, ADR-0022) + view toggle. Issue type and severity are
 * the formal issue control pills (migration 118); they stand beside the
 * category filter rather than replacing it, so one register still holds both
 * risks and issues. Filter values sync to the URL and are server-read by
 * the list page.
 */
export function RiskIssueToolbar({ children }: { children?: React.ReactNode }) {
  return (
    <Toolbar>
      <SearchInput testId="risk-issue-search" />
      <ListFilter
        list="risk-issue.category"
        param="category"
        label={messages.risksIssues.category}
        allLabel={messages.risksIssues.allCategories}
        testId="filter-category"
      />
      <ListFilter
        list="risk-issue.status"
        param="status"
        label={messages.risksIssues.status}
        allLabel={messages.risksIssues.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="risk-issue.issue-type"
        param="issueType"
        label={messages.risksIssues.issueType}
        allLabel={messages.risksIssues.allIssueTypes}
        testId="filter-issue-type"
      />
      <ListFilter
        list="risk-issue.severity"
        param="severity"
        label={messages.risksIssues.severity}
        allLabel={messages.risksIssues.allSeverities}
        testId="filter-severity"
      />
      {children}
    </Toolbar>
  );
}
