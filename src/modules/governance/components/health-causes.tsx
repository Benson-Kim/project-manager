"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { formatDate } from "@/lib/format";
import { app as appMessages, errors as errorsMessages } from "@/lib/messages/common";
import { governance } from "@/lib/messages/governance";
import { projectOverviewHref } from "@/lib/project-links";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { listHealthCausesAction } from "../actions";
import { HEALTH_CAUSES, type HealthCause, type HealthRag } from "../schemas/portfolio";
import type { HealthAnswer } from "./health-answer";
import { HealthTrigger } from "./health-trigger";
import { formatAmountIn, formatPct } from "./portfolio-health";
import { RagPill } from "./rag-pill";
import { governanceReportHref } from "./report-links";

const M = governance.causes;
/** A busy database can take half a minute to answer; past this the wait says so. */
const SLOW_AFTER_MS = 5_000;
const TITLE_MAX = 255;
export const CHARTER_ANCHOR = "charter-estimate";

interface CauseLink {
  href: string;
  title: string;
  detail: string | null;
}

/** The record or records behind one cause, each with its address. */
export function causeLinks(
  projectId: number,
  cause: HealthCause,
  report: HealthAnswer["report"] = null,
): CauseLink[] {
  const home = projectOverviewHref(projectId);
  const title = richTextToPlain(cause.RecordTitle).slice(0, TITLE_MAX) || M.untitled;
  const date = cause.RecordDate ? formatDate(cause.RecordDate) : null;
  const money = (value: number | null) => formatAmountIn(value, cause.CurrencyCode);
  // Without one financial to name, the section lists them for the person to pick from.
  const financials = `${home}/financials${cause.RecordId === null ? "" : `/${cause.RecordId}`}`;
  const invoices = `${home}/financials/monitoring${cause.RecordId === null ? "" : `?f=${cause.RecordId}`}`;
  const choose = cause.RecordId === null ? M.chooseFinancial : null;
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
              title: report
                ? M.reportName(governance.reports.types[report.type], report.number)
                : title,
              detail: date && M.reported(date),
            },
          ];
    case "over-budget":
    case "high-burn":
      return [
        {
          href: invoices,
          title: M.spentOf(
            money(cause.ActualSpent),
            money(cause.AuthorisedBudget),
            formatPct(cause.BurnPct),
          ),
          detail: choose,
        },
      ];
    case "budget-drift":
      return [
        {
          href: `${home}#${CHARTER_ANCHOR}`,
          title: M.charter,
          value: cause.CharterEstimateBudget,
          note: null,
        },
        { href: financials, title: M.authorised, value: cause.AuthorisedBudget, note: choose },
        { href: `${home}/deliverables`, title: M.wbs, value: cause.WbsTotalBudget, note: null },
      ].flatMap(({ value, note, ...link }) =>
        value === null
          ? []
          : [{ ...link, detail: [money(value), note].filter(Boolean).join(" · ") }],
      );
  }
}

/** The dialog hands focus back to the colour after this press, so the field is taken just after. */
function focusCharterEstimate() {
  const field = document.getElementById(CHARTER_ANCHOR)?.querySelector("input");
  if (field) setTimeout(() => field.focus(), 50);
}

function Causes({
  projectId,
  answer,
  onFollow,
}: {
  projectId: number;
  answer: HealthAnswer;
  onFollow: (href: string) => void;
}) {
  return HEALTH_CAUSES.map((kind) => {
    const rows = answer.causes.filter((c) => c.Cause === kind);
    if (rows.length === 0) return null;
    return (
      <section key={kind} aria-labelledby={`cause-${kind}`} data-testid={`cause-${kind}`}>
        <h3
          id={`cause-${kind}`}
          className="flex items-center gap-2 text-heading font-semibold text-ink"
        >
          <RagPill rag={rows[0]!.Rag} />
          {M.kinds[kind]}
        </h3>
        <ul className="mt-1 flex flex-col divide-y divide-line">
          {rows
            .flatMap((row) => causeLinks(projectId, row, answer.report))
            .map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => onFollow(link.href)}
                  data-testid="health-cause"
                  className="flex min-h-control flex-col justify-center py-1 text-sm hover:bg-hover"
                >
                  <span className="font-medium text-accent wrap-anywhere">{link.title}</span>
                  {link.detail ? (
                    <span className="text-xs tabular-nums text-ink-muted">{link.detail}</span>
                  ) : null}
                </Link>
              </li>
            ))}
        </ul>
        {rows[0]!.CauseCount > rows.length ? (
          <p className="pt-1 text-xs text-ink-muted">{M.more(rows[0]!.CauseCount - rows.length)}</p>
        ) : null}
      </section>
    );
  });
}

function Clear({ answer }: { answer: HealthAnswer }) {
  return (
    <div data-testid="health-clear" className="flex flex-col gap-2 text-sm">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <RagPill rag="Green" />
        {M.clear}
      </p>
      {answer.checks.length === 0 ? (
        <p className="text-ink-muted">{M.nothingToCheck}</p>
      ) : (
        <>
          <p className="text-ink-muted">{M.checked}</p>
          <ul className="list-disc pl-5 text-ink">
            {answer.checks.map((check) => (
              <li key={check}>{M.checks[check]}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Unrated() {
  return (
    <div data-testid="health-unrated" className="flex flex-col items-start gap-2 text-sm">
      <RagPill rag={null} />
      <p className="text-ink-muted">{M.unrated}</p>
    </div>
  );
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
  className,
}: {
  projectId: number;
  projectName: string;
  rag: HealthRag | null;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<HealthAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const asked = useRef(0);
  // The page is read again only once the dialog has closed: a refreshed list can move or drop
  // the row this dialog belongs to.
  const pageIsStale = useRef(false);
  const reading = open && answer === null && error === null;

  useEffect(() => {
    if (!reading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [reading]);

  const show = async () => {
    const turn = ++asked.current;
    setOpen(true);
    setAnswer(null);
    setError(null);
    setSlow(false);
    try {
      const result = await listHealthCausesAction({ projectId });
      if (turn !== asked.current) return;
      if (!result.ok) return setError(result.error.message);
      if (result.data.rag !== rag) pageIsStale.current = true;
      setAnswer(result.data);
    } catch {
      // The request never got an answer (the app's server restarting): without this the dialog
      // would say it is reading for good.
      if (turn === asked.current) setError(errorsMessages.INTERNAL);
    }
  };

  const close = () => {
    setOpen(false);
    if (!pageIsStale.current) return;
    pageIsStale.current = false;
    router.refresh();
  };

  const follow = (href: string) => {
    setOpen(false);
    if (href.endsWith(`#${CHARTER_ANCHOR}`)) focusCharterEstimate();
  };

  return (
    <HealthTrigger
      pill={<RagPill rag={rag} />}
      label={rag ? M.open(projectName, governance.rag[rag]) : M.openUnrated(projectName)}
      title={rag ? M.title(projectName) : M.unratedTitle(projectName)}
      open={open}
      onOpen={() => void show()}
      onClose={close}
      testId="health-causes-open"
      className={className}
    >
      <div data-testid="health-causes" className="flex flex-col gap-4 whitespace-normal">
        {error ? (
          <ErrorState title={error} onRetry={() => void show()} />
        ) : answer === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {slow ? M.slow : M.loading}
          </p>
        ) : (
          <>
            {answer.rag !== rag && (answer.rag !== null || answer.state === "unrated") ? (
              <p role="status" className="text-sm font-medium text-ink">
                {M.changed(answer.rag ? governance.rag[answer.rag] : governance.rag.notRated)}
              </p>
            ) : null}
            {answer.finishedStatus ? (
              <p className="text-sm text-ink-muted">{M.finished(answer.finishedStatus)}</p>
            ) : null}
            {answer.state === "changing" ? (
              <div className="flex flex-col items-start gap-2 text-sm">
                <p role="status" className="text-ink">
                  {M.unsettled}
                </p>
                <Button type="button" variant="secondary" onClick={() => void show()}>
                  {appMessages.retry}
                </Button>
              </div>
            ) : answer.state === "clear" ? (
              <Clear answer={answer} />
            ) : answer.state === "unrated" ? (
              <Unrated />
            ) : (
              <Causes projectId={projectId} answer={answer} onFollow={follow} />
            )}
          </>
        )}
      </div>
    </HealthTrigger>
  );
}
