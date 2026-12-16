"use client";

import { actions, confirmDelete as confirmDeleteMessages, feedback } from "@/lib/messages/common";
import { financialControl, financials } from "@/lib/messages/financials";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input, Select } from "@/components/ui/form/inputs";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { SupplierPicker } from "@/modules/suppliers/components/supplier-picker";
import { deleteTransactionAction, updateTransactionAction } from "../actions";
import { rateOf } from "../calc/engine";
import { fiscalYearLabel, fiscalYearOf, horizonYears } from "../calc/fiscal";
import { calcProfiles } from "../calc/sheet";
import {
  applyRate,
  formatMoney,
  formatMoneyField,
  formatPercent,
  parseFraction,
  parseMoney,
} from "../calc/money";
import { TRANSACTION_KINDS, type SheetDto, type TransactionDto } from "../schemas/financial";
import { commitmentChoices, supplierChoices } from "./transaction-choices";
import { useFinancialAction } from "./use-financial-action";

const M = financials;
const FC = financialControl;

function transactionDraftOf(transaction: TransactionDto) {
  return {
    lineId: String(transaction.lineId),
    date: transaction.date,
    fiscalYear: String(transaction.fiscalYear),
    reference: transaction.reference ?? "",
    description: transaction.description ?? "",
    amount: formatMoneyField(transaction.amount),
    kind: transaction.kind,
    commitmentId: transaction.commitmentId === null ? "" : String(transaction.commitmentId),
    purchaseOrderRef: transaction.purchaseOrderRef ?? "",
    supplierId: transaction.supplierId === null ? "" : String(transaction.supplierId),
    isForecast: transaction.isForecast ? "true" : "",
  };
}

/**
 * One invoice in full (ADR-0029), opened from its row in the transactions
 * datasheet like every list's record sheet. The user types the pre-tax amount;
 * the preview shows what it costs the budget at the rate the server will keep:
 * the line's current tax profile for a moved transaction, otherwise the rate
 * captured when it was entered. Deleting is here too.
 */
export function TransactionSheet({
  sheet,
  transaction,
  open,
  onOpenChange,
  canEdit,
  canAddSupplier,
  canDelete,
}: {
  sheet: SheetDto;
  transaction: TransactionDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  /** The viewer may add a supplier while picking one (suppliers:create). */
  canAddSupplier: boolean;
  canDelete: boolean;
}) {
  const f = sheet.financial;
  const years = horizonYears(f.firstFiscalYear, f.horizonYears);
  const [state, setState] = useState(() => transactionDraftOf(transaction));
  const [shownRowVer, setShownRowVer] = useState(transaction.rowVer);
  const [dirty, setDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(dirty);
  const [formSeq, setFormSeq] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const action = useFinancialAction();
  const serverKey = JSON.stringify([
    transaction.id,
    transaction.rowVer,
    transactionDraftOf(transaction),
  ]);
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (fromServerKey !== serverKey) {
    setFromServerKey(serverKey);
    if (!dirty) {
      setState(transactionDraftOf(transaction));
      setShownRowVer(transaction.rowVer);
      setFormSeq((seq) => seq + 1);
      if (action.conflict || action.summary || Object.keys(action.fieldErrors).length > 0) {
        action.reset();
      }
    }
  }
  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!dirty) return;
      e.preventDefault();
      const detail =
        e instanceof CustomEvent ? (e.detail as { resume?: unknown } | undefined) : undefined;
      pendingNavRef.current =
        typeof detail?.resume === "function" ? (detail.resume as () => void) : null;
      setShowUnsaved(true);
    }
    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, [dirty]);
  const closeClean = () => {
    markClean();
    setDirty(false);
    setShowUnsaved(false);
    onOpenChange(false);
  };
  const requestClose = () => {
    pendingNavRef.current = null;
    if (dirty) setShowUnsaved(true);
    else closeClean();
  };
  const discardAndNavigate = () => {
    const resume = pendingNavRef.current;
    pendingNavRef.current = null;
    closeClean();
    resume?.();
  };
  const change = (patch: Partial<typeof state>) => {
    setState((s) => ({ ...s, ...patch }));
    setDirty(true);
  };
  const reload = () => {
    markClean();
    setDirty(false);
    setShowUnsaved(false);
    setState(transactionDraftOf(transaction));
    setShownRowVer(transaction.rowVer);
    setFormSeq((seq) => seq + 1);
    action.reload();
  };

  const derivedYear = fiscalYearOf(state.date, f.startMonth);
  const year = state.fiscalYear ? Number(state.fiscalYear) : derivedYear;
  const rate = useMemo(() => {
    if (
      String(transaction.lineId) === state.lineId &&
      (year === null || year === transaction.fiscalYear)
    )
      return parseFraction(transaction.taxRate) ?? 0n;
    const line = sheet.lines.find((l) => String(l.id) === state.lineId);
    return rateOf(calcProfiles(sheet), line?.taxProfileId ?? null, year ?? undefined);
  }, [sheet, state.lineId, transaction, year]);
  const cents = parseMoney(state.amount);
  const name = transaction.reference ?? transaction.date;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    action.run(
      () =>
        updateTransactionAction({
          transactionId: transaction.id,
          rowVer: shownRowVer,
          ...state,
        }),
      {
        onSuccess: () => {
          closeClean();
        },
      },
    );
  };

  const remove = () =>
    action.run(
      () => deleteTransactionAction({ transactionId: transaction.id, rowVer: shownRowVer }),
      {
        success: feedback.deleted,
        onSuccess: () => {
          setConfirmDelete(false);
          closeClean();
        },
      },
    );
  const err = action.fieldErrors;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={M.editTransaction(name)}
      >
        <form
          key={formSeq}
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-4"
          data-testid="transaction-form"
        >
          <ErrorSummary message={action.summary} />
          {action.conflict ? (
            <Button variant="secondary" onClick={reload}>
              {M.reload}
            </Button>
          ) : null}
          <fieldset disabled={!canEdit} className="flex flex-col gap-4">
            <Field label={M.line} name="lineId" errors={err.lineId}>
              <Select value={state.lineId} onChange={(e) => change({ lineId: e.target.value })}>
                {sheet.lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.description}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={FC.po.kind} name="kind" errors={err.kind}>
                <Select
                  value={state.kind}
                  onChange={(e) => {
                    const kind = TRANSACTION_KINDS.find((k) => k === e.target.value) ?? "actual";
                    change(
                      kind === "committed" ? { kind, commitmentId: "", isForecast: "" } : { kind },
                    );
                  }}
                >
                  {TRANSACTION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {FC.po.kinds[k]}
                    </option>
                  ))}
                </Select>
              </Field>
              {state.kind === "actual" ? (
                <Field label={FC.po.drawsDown} name="commitmentId" errors={err.commitmentId}>
                  <Select
                    value={state.commitmentId}
                    onChange={(e) => change({ commitmentId: e.target.value })}
                  >
                    <option value="">{FC.po.noOrder}</option>
                    {commitmentChoices(sheet, transaction.id).map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <div />
              )}
              <Field label={FC.po.reference} name="purchaseOrderRef" errors={err.purchaseOrderRef}>
                <Input
                  value={state.purchaseOrderRef}
                  maxLength={100}
                  spellCheck={false}
                  onChange={(e) => change({ purchaseOrderRef: e.target.value })}
                />
              </Field>
              <Field label={FC.po.supplier} name="supplierId" errors={err.supplierId}>
                <SupplierPicker
                  projectId={f.projectId}
                  options={supplierChoices(sheet, transaction.supplierId)}
                  value={state.supplierId}
                  emptyLabel={FC.po.lineSupplier}
                  canAdd={canEdit && canAddSupplier}
                  onChange={(supplierId) => change({ supplierId })}
                />
              </Field>
              <Field label={M.date} name="date" errors={err.date}>
                <DatePicker value={state.date} onChange={(e) => change({ date: e.target.value })} />
              </Field>
              <Field label={M.fiscalYear} name="fiscalYear" errors={err.fiscalYear}>
                <Select
                  value={state.fiscalYear}
                  onChange={(e) => change({ fiscalYear: e.target.value })}
                >
                  <option value="">
                    {M.fiscalYearAuto}
                    {derivedYear ? ` (${fiscalYearLabel(derivedYear, f.startMonth)})` : ""}
                  </option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {fiscalYearLabel(y, f.startMonth)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={M.reference} name="reference" errors={err.reference}>
                <Input
                  value={state.reference}
                  maxLength={100}
                  spellCheck={false}
                  onChange={(e) => change({ reference: e.target.value })}
                />
              </Field>
              <Field label={M.amountBeforeTax} name="amount" errors={err.amount}>
                <Input
                  inputMode="decimal"
                  value={state.amount}
                  onChange={(e) => change({ amount: e.target.value })}
                />
              </Field>
              {state.kind === "actual" ? (
                <Field label={M.amountKind} name="isForecast" errors={err.isForecast}>
                  <Select
                    value={state.isForecast}
                    onChange={(e) => change({ isForecast: e.target.value })}
                  >
                    <option value="">{M.amountSpent}</option>
                    <option value="true">{M.amountExpected}</option>
                  </Select>
                </Field>
              ) : null}
            </div>
            <Field label={M.description} name="description" errors={err.description}>
              <Input
                value={state.description}
                maxLength={255}
                onChange={(e) => change({ description: e.target.value })}
              />
            </Field>
          </fieldset>
          <p className="text-sm text-ink-muted tabular-nums" aria-live="polite">
            {M.capturedRate}: {formatPercent(rate)} %
            {cents !== null
              ? ` · ${M.withTax}: ${formatMoney(applyRate(cents, rate), f.currency)}`
              : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit ? (
              <Button type="submit" pending={action.pending} data-testid="save-transaction">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {canDelete ? (
              <Button
                variant="danger"
                data-testid="delete-transaction"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={M.deleteTransaction(name)}
          body={confirmDeleteMessages.body}
          confirmLabel={actions.delete}
          pending={action.pending}
          onConfirm={remove}
        />
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedback.unsavedChangesTitle}
        body={feedback.unsavedChangesBody}
        confirmLabel={feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
