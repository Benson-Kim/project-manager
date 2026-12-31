"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Panel } from "@/components/ui/panel";
import { app as appMessages } from "@/lib/messages/common";
import {
  financialControl as financialControlMessages,
  financials as financialsMessages,
} from "@/lib/messages/financials";
import { setCharterEstimateAction, syncLinesFromWbsAction } from "../actions";
import { formatMoney, parseMoney } from "../calc/money";
import type { Reconciliation } from "../calc/reconciliation";
import { CHARTER_SOURCES, type CharterSource } from "../schemas/control";
import { useFinancialAction } from "./use-financial-action";

const D = financialControlMessages.drift;

function Figure({
  label,
  value,
  currency,
  testId,
}: {
  label: string;
  value: string | null;
  currency: string | null;
  testId: string;
}) {
  return (
    <div className="flex justify-between gap-3" data-testid={testId}>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="tabular-nums text-ink">
        {value === null ? "—" : formatMoney(parseMoney(value) ?? 0n, currency ?? undefined)}
      </dd>
    </div>
  );
}

/**
 * The project's money figures side by side (charter estimate, WBS total, authorised budget and
 * planned total) and whether they have drifted apart, with the two ways to close the gap: bring
 * the WBS-linked budget lines back to their items' budgets, or copy a figure into the charter.
 * Figures in different currencies are never added; the card says so instead.
 */
export function FinancialDriftCard({
  reconciliation: r,
  canSync,
  canSetCharter,
}: {
  reconciliation: Reconciliation;
  canSync: boolean;
  canSetCharter: boolean;
}) {
  const action = useFinancialAction();
  const figure: Record<CharterSource, string | null> = {
    planned: r.planned,
    authorised: r.authorised,
    wbs: r.wbs,
  };
  const sources = CHARTER_SOURCES.filter(
    (source) => figure[source] !== null && figure[source] !== r.charter,
  );
  const toSync = r.financials.filter((f) => f.outOfSyncLines > 0);

  return (
    <Panel
      id="financial-drift-heading"
      title={D.title}
      action={
        r.mixedCurrency ? (
          <Badge value={D.mixed} tone="purple" />
        ) : !r.comparable ? (
          <Badge value={D.nothingToCompare} tone="gray" />
        ) : (
          <Badge value={r.hasDrift ? D.drift : D.inLine} tone={r.hasDrift ? "orange" : "green"} />
        )
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="financial-drift">
        <ErrorSummary message={action.summary} />
        {action.conflict ? (
          <Button variant="secondary" onClick={action.reload}>
            {financialsMessages.reload}
          </Button>
        ) : null}
        {r.mixedCurrency ? <p className="text-ink-muted">{D.mixedNote}</p> : null}
        <dl className="grid gap-1 sm:max-w-md">
          <Figure
            label={D.charter}
            value={r.charter}
            currency={r.currency}
            testId="drift-charter"
          />
          <Figure label={D.wbs} value={r.wbs} currency={r.currency} testId="drift-wbs" />
          <Figure
            label={D.authorised}
            value={r.authorised}
            currency={r.currency}
            testId="drift-authorised"
          />
          <Figure
            label={D.planned}
            value={r.planned}
            currency={r.currency}
            testId="drift-planned"
          />
        </dl>
        {r.mixedCurrency && r.financials.length > 0 ? (
          <ul className="flex flex-col gap-1" data-testid="drift-financials">
            {r.financials.map((f) => (
              <li key={f.id} className="flex flex-wrap justify-between gap-x-3">
                <span>{f.title || appMessages.untitled}</span>
                <span className="tabular-nums text-ink-muted">
                  {D.perFinancial(
                    f.authorised === null
                      ? "—"
                      : formatMoney(parseMoney(f.authorised) ?? 0n, f.currency),
                    formatMoney(parseMoney(f.planned) ?? 0n, f.currency),
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {toSync.map((f) => (
          <div
            key={f.id}
            className="flex flex-wrap items-center justify-between gap-2"
            data-testid="drift-out-of-sync"
          >
            <span className="text-warning">
              {D.outOfSync(f.title || appMessages.untitled, f.outOfSyncLines)}
            </span>
            {canSync ? (
              <Button
                variant="secondary"
                disabled={action.pending}
                onClick={() =>
                  action.run(() => syncLinesFromWbsAction({ financialId: f.id }), {
                    success: (s) => D.synced(s.updated),
                  })
                }
              >
                {D.sync}
              </Button>
            ) : null}
          </div>
        ))}
        {canSetCharter && !r.mixedCurrency && sources.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="drift-charter-actions">
            <span className="text-ink-muted">{D.updateCharter}</span>
            {sources.map((source) => (
              <Button
                key={source}
                variant="secondary"
                disabled={action.pending}
                onClick={() =>
                  action.run(
                    () =>
                      setCharterEstimateAction({
                        projectId: r.projectId,
                        source,
                        rowVer: r.rowVer,
                      }),
                    { success: D.charterUpdated },
                  )
                }
              >
                {D.fromSource[source]}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
