import { financialControl } from "@/lib/messages/financials";
import { governance } from "@/lib/messages/governance";
import { RagPill, type HealthRag } from "./rag-pill";

const M = governance.portfolio;

export interface HealthBadgeRow {
  ComputedHealthRag: HealthRag | null;
  WeightedProgressPct: number | null;
  OverdueDeliverablesCount: number | null;
  MixedCurrency: boolean | null;
  BurnPct: number | null;
}

function formatPct(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)}%` : "—";
}

function Figure({ label, help, value }: { label: string; help: string; value: string }) {
  return (
    <span data-help={help} className="inline-flex items-baseline gap-1 whitespace-nowrap text-xs">
      <span className="text-ink-muted">{label}</span>
      <span className="font-medium tabular-nums text-ink">{value}</span>
    </span>
  );
}

/**
 * One project's health in a line: RAG, progress, overdue items and burn. A project missing from
 * the summary (it was not readable when it loaded) says so rather than showing zeros.
 */
export function ProjectHealthBadges({
  row,
  pill,
}: {
  row: HealthBadgeRow | undefined;
  /** In place of the plain colour: one that opens what is behind it. */
  pill?: React.ReactNode;
}) {
  if (!row) return <span className="text-xs text-ink-faint">{M.notTracked}</span>;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-x-3 gap-y-1"
      data-testid="project-health"
    >
      {pill ?? <RagPill rag={row.ComputedHealthRag ?? null} />}
      <Figure
        label={M.progress}
        help={M.help.progress}
        value={formatPct(row.WeightedProgressPct)}
      />
      <Figure
        label={M.overdue}
        help={M.help.overdue}
        value={row.OverdueDeliverablesCount === null ? "—" : String(row.OverdueDeliverablesCount)}
      />
      <Figure
        label={M.burn}
        help={M.help.burn}
        value={row.MixedCurrency ? financialControl.mixedCurrencies : formatPct(row.BurnPct)}
      />
    </span>
  );
}
