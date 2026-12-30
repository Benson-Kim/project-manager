"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/states";
import { formatDate } from "@/lib/format";
import { errors as errorsMessages } from "@/lib/messages/common";
import { governance } from "@/lib/messages/governance";
import { projectOverviewHref } from "@/lib/project-links";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { listHealthCausesAction } from "../actions";
import { HEALTH_CAUSES, type HealthCause, type HealthRag } from "../schemas/portfolio";
import { formatAmountIn, formatPct } from "./portfolio-health";
import { RagPill } from "./rag-pill";
import { governanceReportHref } from "./report-links";

const M = governance.causes;
/** A busy database can take half a minute to answer; past this the wait says so. */
const SLOW_AFTER_MS = 5_000;
const TITLE_MAX = 255;

interface CauseLink {
  href: string;
  title: string;
  detail: string | null;
}

/** The record or records behind one cause, each with its address. */
export function causeLinks(projectId: number, cause: HealthCause): CauseLink[] {
  const home = projectOverviewHref(projectId);
  const title = richTextToPlain(cause.RecordTitle).slice(0, TITLE_MAX) || M.untitled;
  const date = cause.RecordDate ? formatDate(cause.RecordDate) : null;
  const money = (value: number | null) => formatAmountIn(value, cause.CurrencyCode);
  const financials = `${home}/financials${cause.RecordId === null ? "" : `/${cause.RecordId}`}`;
  switch (cause.Cause) {
    case "overdue-milestone":
    case "overdue-item":
      return [
        {
          href: `${home}/deliverables?d=${cause.RecordId}`,
          title,
          detail: date && M.overdueSince(date),
        },
      ];
    case "high-risk":
      return [
        { href: `${home}/risks-issues?id=${cause.RecordId}`, title, detail: date && M.due(date) },
      ];
    case "report-red":
    case "report-amber":
      return cause.RecordId === null
        ? []
        : [
            {
              href: governanceReportHref(projectId, cause.RecordId),
              title,
              detail: date && M.reported(date),
            },
          ];
    case "over-budget":
    case "high-burn":
      return [
        {
          href: financials,
          title: M.spentOf(
            money(cause.ActualSpent),
            money(cause.AuthorisedBudget),
            formatPct(cause.BurnPct),
          ),
          detail: null,
        },
      ];
    case "budget-drift":
      return [
        { href: home, title: M.charter, value: cause.CharterEstimateBudget },
        { href: financials, title: M.authorised, value: cause.AuthorisedBudget },
        { href: `${home}/deliverables`, title: M.wbs, value: cause.WbsTotalBudget },
      ].flatMap(({ value, ...link }) =>
        value === null ? [] : [{ ...link, detail: money(value) }],
      );
  }
}

/**
 * A project's health colour as a button: it opens what gave the project that colour, the red
 * causes first, and every line leads to the record behind it. The causes are read when asked
 * for, so a page of projects costs no more than it did.
 */
export function HealthCauses({
  projectId,
  projectName,
  rag,
}: {
  projectId: number;
  projectName: string;
  rag: HealthRag | null;
}) {
  const [open, setOpen] = useState(false);
  const [causes, setCauses] = useState<HealthCause[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const asked = useRef(0);
  const reading = open && causes === null && error === null;

  useEffect(() => {
    if (!reading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [reading]);

  if (!rag) return <RagPill rag={null} />;

  const show = async () => {
    const turn = ++asked.current;
    setOpen(true);
    setCauses(null);
    setError(null);
    setSlow(false);
    try {
      const result = await listHealthCausesAction({ projectId });
      if (turn !== asked.current) return;
      if (result.ok) setCauses(result.data);
      else setError(result.error.message);
    } catch {
      // The request never got an answer (the app's server restarting): without this the dialog
      // would say it is reading for good.
      if (turn === asked.current) setError(errorsMessages.INTERNAL);
    }
  };

  const groups = HEALTH_CAUSES.map((kind) => ({
    kind,
    rows: (causes ?? []).filter((c) => c.Cause === kind),
  })).filter((g) => g.rows.length > 0);

  return (
    // A list row opens its project on a click; one here, or in the dialog, is not for the row.
    <span
      className="inline-flex"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => void show()}
        aria-haspopup="dialog"
        aria-label={M.open(projectName, governance.rag[rag])}
        title={M.title(projectName)}
        data-testid="health-causes-open"
        className="inline-flex min-h-6 cursor-pointer items-center rounded-full hover:ring-2 hover:ring-line"
      >
        <RagPill rag={rag} />
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={M.title(projectName)}>
        <div data-testid="health-causes" className="flex flex-col gap-4 whitespace-normal">
          {error ? (
            <ErrorState title={error} onRetry={() => void show()} />
          ) : causes === null ? (
            <p role="status" className="text-sm text-ink-muted">
              {slow ? M.slow : M.loading}
            </p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-ink-muted">{M.none}</p>
          ) : (
            groups.map(({ kind, rows }) => (
              <section key={kind} aria-labelledby={`cause-${kind}`} data-testid={`cause-${kind}`}>
                <h3
                  id={`cause-${kind}`}
                  className="flex items-center gap-2 text-heading font-semibold text-ink"
                >
                  <RagPill rag={rows[0].Rag} />
                  {M.kinds[kind]}
                </h3>
                <ul className="mt-1 flex flex-col divide-y divide-line">
                  {rows
                    .flatMap((row) => causeLinks(projectId, row))
                    .map((link) => (
                      <li key={link.href}>
                        <Link
                          href={link.href}
                          onClick={() => setOpen(false)}
                          data-testid="health-cause"
                          className="flex min-h-control flex-col justify-center py-1 text-sm hover:bg-hover"
                        >
                          <span className="font-medium text-accent wrap-anywhere">
                            {link.title}
                          </span>
                          {link.detail ? (
                            <span className="text-xs tabular-nums text-ink-muted">
                              {link.detail}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    ))}
                </ul>
                {rows[0].CauseCount > rows.length ? (
                  <p className="pt-1 text-xs text-ink-muted">
                    {M.more(rows[0].CauseCount - rows.length)}
                  </p>
                ) : null}
              </section>
            ))
          )}
        </div>
      </Dialog>
    </span>
  );
}
