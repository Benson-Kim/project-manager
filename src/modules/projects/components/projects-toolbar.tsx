"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { closeAfterBlur } from "@/components/ui/form/close-after-blur";
import { Toolbar } from "@/components/ui/toolbar";
import { list as listMessages } from "@/lib/messages/common";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { searchProjectsAction } from "../actions";
import type { ProjectSearchRow } from "../schemas/project";
import { ListFilter } from "@/components/ui/data-view/list-filter";
import { searchWidthClass } from "@/components/ui/data-view/search-input";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";

/**
 * Projects toolbar: the search input doubles as the type-ahead jump-to-project
 * combobox (req 0.1/0.2 — suggestions from usp_Project_Search from the first
 * character; Enter filters the list; picking a suggestion opens the project).
 * Status/priority filters forward 1:1 to usp_Project_List.
 */
export function ProjectsToolbar({ children }: { children?: React.ReactNode }) {
  const router = useAskingRouter();
  const { searchParams, update } = useListUrlState();
  const listboxId = useId();
  const urlQ = searchParams.get("q") ?? "";
  const [prevUrlQ, setPrevUrlQ] = useState(urlQ);
  const [query, setQuery] = useState(urlQ);
  const [suggestions, setSuggestions] = useState<ProjectSearchRow[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);

  if (prevUrlQ !== urlQ) {
    setPrevUrlQ(urlQ);
    setQuery(urlQ);
    if (!urlQ.trim()) {
      setSuggestions([]);
      setOpen(false);
    }
  }

  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, [urlQ]);

  const fetchSuggestions = useCallback(async (prefix: string) => {
    const seq = ++requestSeq.current;
    const result = await searchProjectsAction({ prefix });
    if (seq !== requestSeq.current) return; // stale response
    if (result.ok) {
      setSuggestions(result.data);
      setOpen(result.data.length > 0);
      setActiveIndex(0);
    }
  }, []);

  useEffect(() => () => clearTimeout(debounceRef.current ?? undefined), []);

  const onChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      update({ q: value || null });
      if (value.trim()) void fetchSuggestions(value.trim());
      else {
        setSuggestions([]);
        setOpen(false);
      }
    }, 250);
  };

  const jumpTo = (row: ProjectSearchRow) => {
    setOpen(false);
    router.push(`/projects/${row.ProjectId}`);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (open) setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1));
      else if (suggestions.length > 0) setOpen(true);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      if (open && suggestions[activeIndex]) {
        event.preventDefault();
        jumpTo(suggestions[activeIndex]);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <Toolbar>
      <div className={`relative ${searchWidthClass}`}>
        <label>
          <span className="sr-only">{listMessages.search}</span>
          <input
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={
              open && suggestions[activeIndex]
                ? `${listboxId}-${suggestions[activeIndex].ProjectId}`
                : undefined
            }
            autoComplete="off"
            placeholder={listMessages.search}
            data-testid="projects-search"
            className="min-h-control w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink"
            value={query}
            onChange={(e) => onChange(e.target.value)}
            onBlur={(e) => closeAfterBlur(e.currentTarget, () => setOpen(false))}
            onKeyDown={onKeyDown}
          />
        </label>
        <ul
          id={listboxId}
          role="listbox"
          aria-label={projectsMessages.jumpToProject}
          hidden={!open}
          className="absolute z-(--z-dropdown) mt-1 max-h-60 w-full overflow-auto rounded-lg border border-line bg-surface-raised shadow-lg"
        >
          {suggestions.map((row, index) => (
            <li
              key={row.ProjectId}
              id={`${listboxId}-${row.ProjectId}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`flex min-h-control cursor-pointer items-center px-3 text-sm first:rounded-t-lg last:rounded-b-lg ${
                index === activeIndex ? "bg-accent-soft text-ink" : "text-ink-muted hover:text-ink"
              }`}
              onMouseDown={(e) => {
                e.preventDefault();
                jumpTo(row);
              }}
              onMouseEnter={() => setActiveIndex(index)}
            >
              {row.ProjectName}
            </li>
          ))}
        </ul>
      </div>
      <ListFilter
        list="project.status"
        param="status"
        label={projectsMessages.status}
        allLabel={projectsMessages.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="project.priority"
        param="priority"
        label={projectsMessages.priority}
        allLabel={projectsMessages.allPriorities}
        testId="filter-priority"
      />
      {children}
    </Toolbar>
  );
}
