import { currencySymbol } from "@/lib/currency/currencies";
import type { HealthRag, PortfolioProjectRow } from "../schemas/portfolio";

/** Worst first: the order a watchlist is read in. */
const RAG_RANK: Record<HealthRag, number> = { Red: 0, Amber: 1, Green: 2 };

export type RagFilter = HealthRag | "All";

export const RAG_FILTERS: readonly RagFilter[] = ["All", "Red", "Amber", "Green"];

export const MILESTONE_WINDOW_DAYS = 14;

/**
 * A project's health, as the server computed it from what this person may read: overdue
 * milestones, spend against budget, high risks, budget drift and the latest status pack.
 */
export function projectRag(row: Pick<PortfolioProjectRow, "ComputedHealthRag">): HealthRag | null {
  return row.ComputedHealthRag ?? null;
}

const FINISHED_STATUSES: readonly string[] = ["completed", "cancelled"];

/** Whether a project is still being run. The status list can be edited, so only these two end one. */
export function isOpenProject(row: { ProjectStatus: string | null }): boolean {
  return !FINISHED_STATUSES.includes(row.ProjectStatus?.trim().toLowerCase() ?? "");
}

/** The rows a project list shows: the open ones, unless the finished are asked for too. */
export function listedProjects(
  rows: readonly PortfolioProjectRow[],
  withFinished: boolean,
): PortfolioProjectRow[] {
  return withFinished ? [...rows] : rows.filter(isOpenProject);
}

export function filterByRag(
  rows: readonly PortfolioProjectRow[],
  filter: RagFilter,
): PortfolioProjectRow[] {
  return filter === "All" ? [...rows] : rows.filter((row) => projectRag(row) === filter);
}

export function parseRagFilter(raw: string | null | undefined): RagFilter {
  return RAG_FILTERS.find((f) => f === raw) ?? "All";
}

const sum = (values: readonly (number | null | undefined)[]): number | null => {
  const known = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
};

const dayStart = (value: Date) =>
  Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());

/** Whether a date falls from today up to `days` days ahead, by calendar day. */
export function isWithinDays(date: Date | null | undefined, today: Date, days: number): boolean {
  if (!date) return false;
  const delta = (dayStart(date) - dayStart(today)) / 86_400_000;
  return delta >= 0 && delta <= days;
}

/** Spend against budget in one currency. */
export interface CurrencyTotals {
  /** The currency code; "" for figures kept without one. */
  currency: string;
  spent: number | null;
  budget: number | null;
  /** Spent over authorised budget, in percent to one decimal, as each project's; null without a budget. */
  burnPct: number | null;
}

export interface PortfolioKpis {
  activeProjects: number;
  amberOrRed: number;
  milestonesSoon: number;
  /** null when no project shares its risks with this person. */
  highRisks: number | null;
  /** The totals below, only when every project's money is in one currency. */
  spent: number | null;
  budget: number | null;
  burnPct: number | null;
  currency: string | null;
  /** Money in more than one currency, so no portfolio total: see byCurrency. */
  mixedCurrencies: boolean;
  byCurrency: CurrencyTotals[];
}

const burnOf = (spent: number | null, budget: number | null) =>
  spent !== null && budget ? Math.round((spent / budget) * 1000) / 10 : null;

/**
 * Spend and budget added up per currency, never across currencies, over the projects whose own burn
 * is known: spending with no budget to set it against would make the total disagree with every row.
 */
export function currencyTotals(rows: readonly PortfolioProjectRow[]): CurrencyTotals[] {
  const groups = new Map<string, PortfolioProjectRow[]>();
  for (const row of rows) {
    if (row.BurnPct === null) continue;
    const code = row.CurrencyCode ?? "";
    groups.set(code, [...(groups.get(code) ?? []), row]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, group]) => {
      const spent = sum(group.map((r) => r.ActualSpent ?? 0));
      const budget = sum(group.map((r) => r.AuthorisedBudget));
      return { currency, spent, budget, burnPct: burnOf(spent, budget) };
    });
}

/**
 * The home strip's five figures, from the rows the person may read. A metric whose module is
 * hidden from them arrives as null and is left out of the sums, never counted as zero. Money is
 * totalled only when it is all in one currency. Finished projects count in none of the five.
 */
export function portfolioKpis(all: readonly PortfolioProjectRow[], today: Date): PortfolioKpis {
  const rows = all.filter(isOpenProject);
  const byCurrency = currencyTotals(rows);
  const mixedCurrencies = byCurrency.length > 1 || rows.some((r) => r.MixedCurrency === true);
  const single = !mixedCurrencies && byCurrency.length === 1 ? byCurrency[0]! : null;
  return {
    activeProjects: rows.length,
    amberOrRed: rows.filter((r) => {
      const rag = projectRag(r);
      return rag === "Red" || rag === "Amber";
    }).length,
    milestonesSoon: rows.filter((r) =>
      isWithinDays(r.NextMilestoneDate, today, MILESTONE_WINDOW_DAYS),
    ).length,
    highRisks: sum(rows.map((r) => r.OpenHighRisksCount)),
    spent: single?.spent ?? null,
    budget: single?.budget ?? null,
    burnPct: single?.burnPct ?? null,
    currency: single?.currency ?? null,
    mixedCurrencies,
    byCurrency,
  };
}

export const PORTFOLIO_SORTS = ["name", "health", "progress", "burn", "overdue"] as const;

export type PortfolioSort = (typeof PORTFOLIO_SORTS)[number];

export function parsePortfolioSort(raw: string | null | undefined): PortfolioSort {
  return PORTFOLIO_SORTS.find((s) => s === raw) ?? "health";
}

/** Unknown values sort last whichever way the column runs. */
const byNumber = (
  a: number | null | undefined,
  b: number | null | undefined,
  direction: 1 | -1,
): number => {
  const known = (v: number | null | undefined) => typeof v === "number" && Number.isFinite(v);
  if (!known(a) && !known(b)) return 0;
  if (!known(a)) return 1;
  if (!known(b)) return -1;
  return ((a as number) - (b as number)) * direction;
};

export function sortPortfolio(
  rows: readonly PortfolioProjectRow[],
  sort: PortfolioSort,
): PortfolioProjectRow[] {
  const byName = (a: PortfolioProjectRow, b: PortfolioProjectRow) =>
    a.ProjectName.localeCompare(b.ProjectName);
  const compare: Record<PortfolioSort, (a: PortfolioProjectRow, b: PortfolioProjectRow) => number> =
    {
      name: byName,
      health: (a, b) => {
        const ra = projectRag(a);
        const rb = projectRag(b);
        return byNumber(ra ? RAG_RANK[ra] : null, rb ? RAG_RANK[rb] : null, 1) || byName(a, b);
      },
      progress: (a, b) => byNumber(a.WeightedProgressPct, b.WeightedProgressPct, 1) || byName(a, b),
      burn: (a, b) => byNumber(a.BurnPct, b.BurnPct, -1) || byName(a, b),
      overdue: (a, b) =>
        byNumber(a.OverdueDeliverablesCount, b.OverdueDeliverablesCount, -1) || byName(a, b),
    };
  return [...rows].sort(compare[sort]);
}

export function matchesProject(row: PortfolioProjectRow, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  return q === "" || row.ProjectName.toLocaleLowerCase().includes(q);
}

/** Amounts on the health views: whole units, grouped the same way on server and client. */
const AMOUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function formatAmount(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? AMOUNT.format(value) : "—";
}

/** A whole-unit amount with its currency's symbol, when it has one. */
export function formatAmountIn(
  value: number | null | undefined,
  currency: string | null | undefined,
): string {
  const amount = formatAmount(value);
  const symbol = currencySymbol(currency);
  return amount === "—" || !symbol ? amount : `${symbol} ${amount}`;
}

export function formatPct(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)}%` : "—";
}
