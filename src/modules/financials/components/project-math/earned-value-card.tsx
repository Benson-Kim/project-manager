"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button-styles";
import { currencySymbol } from "@/lib/currency/currencies";
import { formatDate } from "@/lib/format";
import { financialControl, financials } from "@/lib/messages/financials";
import { earnedValue } from "../../calc/project-math";
import { formatCurrency, formatDecimal } from "../../calc/project-format";
import type { EvmSnapshotDto } from "../../schemas/control";
import {
  Actions,
  Card,
  type CardProps,
  Field,
  FieldGrid,
  Kv,
  MiniStat,
  Note,
  PipeButton,
  Rows,
  useReportValues,
  useStartValues,
} from "./card-ui";

const M = financials.projectMath.earnedValue;
const L = financialControl.evm;

type Mode = "live" | "manual";

export function EarnedValueCard({ onUse, currency, initial: saved, onChange, live }: CardProps) {
  const startWith = useStartValues(saved, { bac: "", pv: "", ev: "", ac: "" });
  const [form, setForm] = useState(startWith);
  useReportValues(onChange, form);
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }));

  const evm = live?.evm ?? null;
  const [mode, setMode] = useState<Mode>(evm && evm.bac !== null ? "live" : "manual");
  const isLive = mode === "live" && evm !== null;
  const figures = isLive
    ? { bac: evm.bac ?? "", pv: evm.pv ?? "", ev: evm.ev ?? "", ac: evm.ac ?? "" }
    : form;
  const metrics = earnedValue(figures);
  const symbol = isLive ? currencySymbol(evm.currency) : currency;
  const money = (value: number | null) => formatCurrency(value, { symbol });
  const scale = Math.max(metrics.bac ?? 0, metrics.pv ?? 0, metrics.ev ?? 0, metrics.ac ?? 0) || 1;
  const width = (value: number | null) =>
    `${Math.max(0, Math.min(100, ((value ?? 0) / scale) * 100))}%`;

  const bars = [
    { label: "PV", value: metrics.pv, fill: "bg-accent-strong" },
    { label: "EV", value: metrics.ev, fill: "bg-success" },
    { label: "AC", value: metrics.ac, fill: "bg-danger" },
  ];

  return (
    <Card icon="◱" name={M.name}>
      {evm ? (
        <div role="group" aria-label={L.source} className="flex flex-wrap gap-1">
          {(["live", "manual"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
              className={buttonClass(mode === option ? "primary" : "secondary", "compact")}
            >
              {L.modes[option]}
            </button>
          ))}
        </div>
      ) : null}
      {isLive ? (
        <LiveFigures evm={evm} money={money} />
      ) : (
        <FieldGrid>
          <Field label={M.bac} code="BAC" value={form.bac} onChange={set("bac")} />
          <Field label={M.pv} code="PV" value={form.pv} onChange={set("pv")} />
          <Field label={M.ev} code="EV" value={form.ev} onChange={set("ev")} />
          <Field label={M.ac} code="AC" value={form.ac} onChange={set("ac")} />
        </FieldGrid>
      )}

      <div className="grid grid-cols-3 gap-2">
        <MiniStat
          label={M.cpi}
          testId="ev-cpi"
          value={formatDecimal(metrics.cpi)}
          tone={metrics.cpi === null ? "neutral" : metrics.cpi >= 1 ? "good" : "bad"}
        />
        <MiniStat
          label={M.spi}
          value={formatDecimal(metrics.spi)}
          tone={metrics.spi === null ? "neutral" : metrics.spi >= 1 ? "accent" : "warn"}
        />
        <MiniStat
          label={M.complete}
          value={
            metrics.pctComplete === null ? "—" : `${formatDecimal(metrics.pctComplete * 100, 0)}%`
          }
        />
      </div>

      <div className="flex flex-col gap-2">
        {bars.map((bar) => (
          <div
            className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2.5"
            key={bar.label}
          >
            <span className="font-mono text-[0.6875rem] text-ink-muted">{bar.label}</span>
            <span className="block h-2 overflow-hidden rounded-full bg-surface-sunken">
              <span
                className={`block h-full rounded-full ${bar.fill}`}
                style={{ width: width(bar.value) }}
              />
            </span>
            <span className="font-mono text-[0.6875rem] whitespace-nowrap text-ink-muted">
              {money(bar.value)}
            </span>
          </div>
        ))}
      </div>

      <Rows>
        <Kv
          label={M.cv}
          code="CV"
          value={money(metrics.cv)}
          tone={metrics.cv === null ? "neutral" : metrics.cv >= 0 ? "good" : "bad"}
          chip={
            metrics.cv === null ? undefined : (
              <Badge
                value={metrics.cv >= 0 ? M.underBudget : M.overBudget}
                tone={metrics.cv >= 0 ? "green" : "red"}
              />
            )
          }
        />
        <Kv
          label={M.sv}
          code="SV"
          value={money(metrics.sv)}
          tone={metrics.sv === null ? "neutral" : metrics.sv >= 0 ? "good" : "bad"}
          chip={
            metrics.sv === null ? undefined : (
              <Badge
                value={metrics.sv >= 0 ? M.ahead : M.behind}
                tone={metrics.sv >= 0 ? "green" : "yellow"}
              />
            )
          }
        />
        <Kv label={M.eac} code="EAC" value={money(metrics.eac)} />
        <Kv label={M.etc} code="ETC" value={money(metrics.etc)} />
        <Kv
          label={M.vac}
          code="VAC"
          value={money(metrics.vac)}
          tone={metrics.vac === null ? "neutral" : metrics.vac >= 0 ? "good" : "bad"}
        />
        <Kv label={M.tcpi} code="TCPI" value={formatDecimal(metrics.tcpi)} />
      </Rows>

      <Note>
        {M.noteVariance}
        <br />
        {M.noteForecast}
      </Note>

      <Actions>
        <PipeButton
          value={metrics.cpi}
          label={M.useCpi}
          display={formatDecimal(metrics.cpi, 2)}
          onUse={onUse}
          primary
        />
        <PipeButton
          value={metrics.eac}
          label={M.useEac}
          display={money(metrics.eac)}
          onUse={onUse}
        />
        <PipeButton value={metrics.cv} label={M.useCv} display={money(metrics.cv)} onUse={onUse} />
      </Actions>
    </Card>
  );
}

const toNumber = (value: string | null) => (value === null ? null : Number(value));

/**
 * The project's own figures as of today, read only: where BAC and PV came from, what AC holds,
 * the hours planned and logged, and what the reader may not see. Money in several currencies
 * is never added, so the figures stay empty and the card says why.
 */
function LiveFigures({
  evm,
  money,
}: {
  evm: EvmSnapshotDto;
  money: (value: number | null) => string;
}) {
  const hours = (value: number | null) => (value === null ? "—" : formatDecimal(value, 2));
  return (
    <div className="flex flex-col gap-2" data-testid="ev-live">
      {evm.mixedCurrency ? <Note tone="warning">{L.mixed}</Note> : null}
      <Rows>
        <Kv label={M.bac} code="BAC" value={money(toNumber(evm.bac))} />
        <Kv label={M.pv} code="PV" value={money(toNumber(evm.pv))} />
        <Kv label={M.ev} code="EV" value={money(toNumber(evm.ev))} />
        <Kv label={M.ac} code="AC" value={money(toNumber(evm.ac))} />
        <Kv label={L.plannedHours} value={hours(evm.plannedHours)} />
        <Kv label={L.loggedHours} value={hours(evm.actualHours)} />
      </Rows>
      <Note>
        {L.asOf(formatDate(evm.asOf))} {L.bacFrom[evm.bacSource]} {L.pvFrom[evm.pvSource]}
        {evm.acLabour !== null && Number(evm.acLabour) !== 0
          ? ` ${L.labourIncluded(money(toNumber(evm.acLabour)))}`
          : ""}
      </Note>
      {!evm.canReadDeliverables || !evm.canReadTransactions || !evm.labourIncluded ? (
        <Note tone="warning">
          {[
            evm.canReadDeliverables ? null : L.hiddenDeliverables,
            evm.canReadTransactions ? null : L.hiddenTransactions,
            evm.labourIncluded ? null : L.hiddenTime,
          ]
            .filter(Boolean)
            .join(" ")}
        </Note>
      ) : null}
    </div>
  );
}
