import { messages } from "@/lib/messages";

import type { PortfolioProjectRow } from "../schemas/portfolio";
import { formatPct, projectRag } from "./portfolio-health";
import { RagPill } from "./rag-pill";

const M = messages.governance.portfolio;

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap text-xs">
      <span className="text-ink-muted">{label}</span>
      <span className="font-medium tabular-nums text-ink">{value}</span>
    </span>
  );
}

/**
 * One project's health in a line: RAG, progress, overdue items and burn. A project missing from
 * the summary (it was not readable when it loaded) says so rather than showing zeros.
 */
export function ProjectHealthBadges({ row }: { row: PortfolioProjectRow | undefined }) {
  if (!row) return <span className="text-xs text-ink-faint">{M.notTracked}</span>;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-x-3 gap-y-1"
      data-testid="project-health"
    >
      <RagPill rag={projectRag(row)} />
      <Figure label={M.progress} value={formatPct(row.WeightedProgressPct)} />
      <Figure
        label={M.overdue}
        value={row.OverdueDeliverablesCount === null ? "—" : String(row.OverdueDeliverablesCount)}
      />
      <Figure
        label={M.burn}
        value={
          row.MixedCurrency ? messages.financialControl.mixedCurrencies : formatPct(row.BurnPct)
        }
      />
    </span>
  );
}
