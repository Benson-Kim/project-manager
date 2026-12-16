"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Toolbar } from "@/components/ui/toolbar";
import { questionsAnswers } from "@/lib/messages/projects";

/**
 * Q&A toolbar: search + category/priority filters (managed lists, ADR-0022) +
 * view toggle. Filter values sync to the URL (searchParams) and are server-read
 * by the list page — no client-side filtering.
 */
export function QuestionsAnswersToolbar({ children }: { children?: React.ReactNode }) {
  return (
    <Toolbar>
      <SearchInput testId="qa-search" />
      <ListFilter
        list="question-answer.category"
        param="category"
        label={questionsAnswers.category}
        allLabel={questionsAnswers.allCategories}
        testId="filter-category"
      />
      <ListFilter
        list="question-answer.priority"
        param="priority"
        label={questionsAnswers.priority}
        allLabel={questionsAnswers.allPriorities}
        testId="filter-priority"
      />
      {children}
    </Toolbar>
  );
}
