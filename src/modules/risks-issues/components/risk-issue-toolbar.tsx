"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Toolbar } from "@/components/ui/toolbar";
import { risksIssues as risksIssuesMessages } from "@/lib/messages/projects";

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
        label={risksIssuesMessages.category}
        allLabel={risksIssuesMessages.allCategories}
        testId="filter-category"
      />
      <ListFilter
        list="risk-issue.status"
        param="status"
        label={risksIssuesMessages.status}
        allLabel={risksIssuesMessages.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="risk-issue.issue-type"
        param="issueType"
        label={risksIssuesMessages.issueType}
        allLabel={risksIssuesMessages.allIssueTypes}
        testId="filter-issue-type"
      />
      <ListFilter
        list="risk-issue.severity"
        param="severity"
        label={risksIssuesMessages.severity}
        allLabel={risksIssuesMessages.allSeverities}
        testId="filter-severity"
      />
      {children}
    </Toolbar>
  );
}
