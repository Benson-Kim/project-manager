"use client";

import type { LookupListKey } from "@/lib/lookup-lists";
import { Select } from "../form/inputs";
import { ListOptions } from "../lookup-lists";
import { useListUrlState } from "./use-list-url-state";

/** A toolbar filter kept in the URL (`?<param>=`), which the page forwards to its list proc. */
export function UrlFilter({
  param,
  label,
  allLabel,
  testId,
  className = "w-auto",
  children,
}: {
  /** URL parameter, e.g. "status". */
  param: string;
  /** Accessible name (the column header). */
  label: string;
  /** The "no filter" option, e.g. "All statuses". */
  allLabel: string;
  testId?: string;
  /** The select's own classes; compact tool rows pass a smaller size. */
  className?: string;
  /** The options, given the current choice. */
  children: (current: string | null) => React.ReactNode;
}) {
  const { searchParams, update } = useListUrlState();
  const value = searchParams.get(param) ?? "";
  return (
    <label className="print:hidden">
      <span className="sr-only">{label}</span>
      <Select
        name={param}
        data-testid={testId}
        value={value}
        onChange={(e) => update({ [param]: e.target.value || null, page: null })}
        className={className}
      >
        <option value="">{allLabel}</option>
        {children(value || null)}
      </Select>
    </label>
  );
}

/** A filter on a managed dropdown list (ADR-0022): offers the list's live options. */
export function ListFilter({
  list,
  ...filter
}: Omit<React.ComponentProps<typeof UrlFilter>, "children"> & { list: LookupListKey }) {
  return (
    <UrlFilter {...filter}>{(current) => <ListOptions list={list} current={current} />}</UrlFilter>
  );
}
