"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form/inputs";
import { HelpHint } from "@/components/ui/help-hint";
import { ProgressBar } from "@/components/ui/progress-bar";
import { ProjectLink } from "@/components/ui/project-link";
import { formatDate } from "@/lib/format";
import { financialControl as financialControlMessages } from "@/lib/messages/financials";
import { governance as governanceMessages } from "@/lib/messages/governance";

import type { ProjectWork } from "@/modules/assignments/my-work";

import type { PortfolioProjectRow } from "../schemas/portfolio";
import {
  RAG_FILTERS,
  filterByRag,
  formatAmount,
  formatAmountIn,
  formatPct,
  isOpenProject,
  listedProjects,
  matchesProject,
  parseRagFilter,
  portfolioKpis,
  projectRag,
  sortPortfolio,
  type RagFilter,
} from "./portfolio-health";
import { HealthCauses } from "./health-causes";
import { ProjectPanel } from "./project-panel";

const M = governanceMessages.portfolio;
const R = governanceMessages.rag;

/** The viewer's day as a UTC midnight, the way DATE columns arrive from the driver. */
export function dayOf(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00Z`);
}

function Tile({
  label,
  help,
  value,
  detail,
  testId,
}: {
  label: string;
  help: string;
  value: string;
  detail?: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface p-3 shadow-sm"
    >
      <dt className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        {label}
        <HelpHint label={help} />
      </dt>
      <dd className="text-2xl font-semibold tabular-nums text-ink">{value}</dd>
      {detail ? <dd className="truncate text-xs text-ink-muted">{detail}</dd> : null}
    </div>
  );
}

export function PortfolioKpiTiles({
  rows,
  today,
}: {
  rows: readonly PortfolioProjectRow[];
  today: string;
}) {
  const kpis = portfolioKpis(rows, dayOf(today));
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <Tile
        testId="kpi-active"
        label={M.activeProjects}
        help={M.help.activeProjects}
        value={String(kpis.activeProjects)}
      />
      <Tile
        testId="kpi-amber-red"
        label={M.amberOrRed}
        help={M.help.amberOrRed}
        value={String(kpis.amberOrRed)}
      />
      <Tile
        testId="kpi-milestones"
        label={M.milestonesIn14Days}
        help={M.help.milestones}
        value={String(kpis.milestonesSoon)}
      />
      <Tile
        testId="kpi-high-risks"
        label={M.highRisks}
        help={M.help.highRisksTile}
        value={kpis.highRisks === null ? "—" : String(kpis.highRisks)}
      />
      {kpis.mixedCurrencies ? (
        <Tile
          testId="kpi-burn"
          label={M.portfolioBurn}
          help={M.help.portfolioBurn}
          value={financialControlMessages.mixedCurrencies}
          detail={kpis.byCurrency
            .map((c) => {
              // Several currencies can share a narrow symbol ($), so each total names its code.
              const figures = c.budget
                ? `${formatPct(c.burnPct)} · ${M.burnOf(formatAmount(c.spent ?? 0), formatAmount(c.budget))}`
                : formatAmount(c.spent);
              return c.currency ? `${c.currency} ${figures}` : figures;
            })
            .join("; ")}
        />
      ) : (
        <Tile
          testId="kpi-burn"
          label={M.portfolioBurn}
          help={M.help.portfolioBurn}
          value={formatPct(kpis.burnPct)}
          detail={
            kpis.budget
              ? M.burnOf(
                  formatAmountIn(kpis.spent ?? 0, kpis.currency),
                  formatAmountIn(kpis.budget, kpis.currency),
                )
              : M.noBudget
          }
        />
      )}
    </dl>
  );
}

function RagFilterBar({ value, onChange }: { value: RagFilter; onChange: (f: RagFilter) => void }) {
  return (
    <div role="group" aria-label={M.filterLabel} className="flex flex-wrap gap-1">
      {RAG_FILTERS.map((filter) => (
        <button
          key={filter}
          type="button"
          aria-pressed={value === filter}
          data-testid={`rag-filter-${filter.toLowerCase()}`}
          onClick={() => onChange(filter)}
          className="min-h-control rounded-md border border-line px-3 text-sm text-ink aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-strong"
        >
          {filter === "All" ? M.filterAll : R[filter]}
        </button>
      ))}
    </div>
  );
}

const HEAD_CELL = "sticky top-0 z-1 bg-surface-raised px-3 py-2 font-medium";
/** Rows shown at first, and added by each press of Show more. */
const TABLE_STEP = 25;

/** Named by its label alone, so a screen reader does not repeat the help with every cell. */
function HelpHeader({ label, help, end }: { label: string; help: string; end?: boolean }) {
  return (
    <th scope="col" aria-label={label} className={`${HEAD_CELL} ${end ? "text-right" : ""}`}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        {label}
        <HelpHint label={help} />
      </span>
    </th>
  );
}

/**
 * The health columns every portfolio table shares. A metric the person cannot read in that
 * project (its module is hidden from them) shows as a dash, never as zero.
 */
export function PortfolioTable({
  rows,
  caption,
  testId,
}: {
  rows: readonly PortfolioProjectRow[];
  caption: string;
  testId: string;
}) {
  const [limit, setLimit] = useState(TABLE_STEP);
  const hidden = rows.length - limit;
  return (
    <div className="flex flex-col gap-2">
      <div
        className="relative max-h-[70dvh] overflow-auto rounded-md border border-line print:max-h-none"
        tabIndex={0}
        role="region"
        aria-label={caption}
      >
        <table className="min-w-full border-collapse text-sm" data-testid={testId}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line bg-surface-raised text-left">
              <th scope="col" className={HEAD_CELL}>
                {M.project}
              </th>
              <HelpHeader label={M.rag} help={M.help.rag} />
              <HelpHeader label={M.progress} help={M.help.progress} />
              <HelpHeader label={M.overdue} help={M.help.overdue} end />
              <HelpHeader label={M.nextMilestone} help={M.help.nextMilestone} />
              <HelpHeader label={M.burn} help={M.help.burn} end />
              <HelpHeader label={M.risks} help={M.help.highRisks} end />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((row) => (
              <tr key={row.ProjectId} className="border-b border-line align-middle last:border-b-0">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <ProjectLink projectId={row.ProjectId} className="font-medium text-accent">
                    {row.ProjectName}
                  </ProjectLink>
                  {isOpenProject(row) ? null : (
                    <span className="block text-xs text-ink-muted">{row.ProjectStatus}</span>
                  )}
                </th>
                <td className="px-3 py-2">
                  <HealthCauses
                    projectId={row.ProjectId}
                    projectName={row.ProjectName}
                    rag={projectRag(row)}
                  />
                </td>
                <td className="px-3 py-2">
                  {row.WeightedProgressPct === null ? (
                    "—"
                  ) : (
                    <ProgressBar
                      value={row.WeightedProgressPct}
                      label={M.progress}
                      className="w-32"
                    />
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.OverdueDeliverablesCount ?? "—"}
                </td>
                <td className="px-3 py-2">
                  {row.NextMilestoneName ? (
                    <span className="flex flex-col">
                      <span className="wrap-anywhere">{row.NextMilestoneName}</span>
                      <span className="text-xs tabular-nums text-ink-muted">
                        {formatDate(row.NextMilestoneDate)}
                      </span>
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPct(row.BurnPct)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.OpenHighRisksCount ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hidden > 0 ? (
        <div>
          <Button variant="secondary" onClick={() => setLimit(limit + TABLE_STEP)}>
            {M.showMore(Math.min(hidden, TABLE_STEP), rows.length)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const FILTER_PARAM = "health";

/** The colour is kept in the address, so Back from a project finds the list as it was left. */
function keepFilter(filter: RagFilter) {
  const url = new URL(window.location.href);
  if (filter === "All") url.searchParams.delete(FILTER_PARAM);
  else url.searchParams.set(FILTER_PARAM, filter);
  window.history.replaceState(null, "", url);
}

/**
 * The dashboard's portfolio strip: five figures across every active project the person may
 * read, then a watchlist they can narrow to one health colour. Nothing shows when they can
 * read no project; a failed load says so instead of showing zeros.
 */
export function PortfolioHealthStrip({
  rows,
  today,
  work = null,
}: {
  /** null when the summary could not be loaded. */
  rows: readonly PortfolioProjectRow[] | null;
  /** The viewer's day, YYYY-MM-DD. */
  today: string;
  /** The reader's open work by project; null when it could not be counted. */
  work?: Readonly<Record<number, ProjectWork>> | null;
}) {
  const headingId = useId();
  const filter = parseRagFilter(useSearchParams().get(FILTER_PARAM));
  const [query, setQuery] = useState("");
  const open = useMemo(() => listedProjects(rows ?? [], false), [rows]);
  const visible = useMemo(
    () =>
      sortPortfolio(
        filterByRag(open, filter).filter((row) => matchesProject(row, query)),
        "health",
      ),
    [open, filter, query],
  );

  if (rows !== null && rows.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="portfolio-health-strip"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold text-ink">
          {M.title}
        </h2>
        <Link
          href="/reports"
          className="inline-flex min-h-control items-center text-sm text-accent"
        >
          {M.viewAllReports}
        </Link>
      </div>
      {rows === null ? (
        <p className="text-sm text-ink-muted" role="status">
          {M.unavailable}
        </p>
      ) : (
        <>
          <PortfolioKpiTiles rows={rows} today={today} />
          <ProjectPanel rows={rows} work={work} />
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-heading font-semibold text-ink">{M.watchlist}</h3>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label={governanceMessages.portfolioHub.searchProjects}
                  placeholder={governanceMessages.portfolioHub.searchProjects}
                  data-testid="watchlist-search"
                  className="w-full sm:w-56"
                />
                <RagFilterBar value={filter} onChange={keepFilter} />
              </div>
            </div>
            {visible.length === 0 ? (
              <p className="text-sm text-ink-muted">
                {open.length === 0 ? M.noOpen : query.trim() ? M.emptySearchOpen : M.emptyFiltered}
              </p>
            ) : (
              <PortfolioTable rows={visible} caption={M.watchlist} testId="portfolio-watchlist" />
            )}
          </div>
        </>
      )}
    </section>
  );
}
