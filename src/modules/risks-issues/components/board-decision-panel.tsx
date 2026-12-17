"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { toDateInput } from "@/lib/format";
import { errors } from "@/lib/messages/common";
import { risksIssues } from "@/lib/messages/projects";
import { notifySaved } from "@/lib/cross-window";
import { linkRiskIssueDecisionAction } from "../actions";
import { shownBoardDecision } from "../schemas/board-decision-form";
import { linkRiskIssueDecisionInput, type RiskIssueRow } from "../schemas/risk-issue";

/**
 * What the board decided on one issue — its own form and its own action
 * (usp_RiskIssue_LinkDecision), kept apart from the record's own fields: saving
 * the issue never restates the decision, and recording the decision never
 * rewrites the issue. Choosing no decision clears the three fields with it, and
 * text typed without a decision is refused rather than dropped.
 */
export function BoardDecisionPanel({
  item,
  decisions,
  canEdit,
  onDirtyChange,
}: {
  item: RiskIssueRow;
  decisions: { id: number; label: string }[];
  canEdit: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const form = useZodForm(linkRiskIssueDecisionInput);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [decisionId, setDecisionId] = useState(item.DecisionId ? String(item.DecisionId) : "");
  const [decisionSummary, setDecisionSummary] = useState(item.DecisionSummary ?? "");
  const [decisionDate, setDecisionDate] = useState(toDateInput(item.DecisionDate));
  const [approvedBy, setApprovedBy] = useState(item.ApprovedBy ?? "");
  const [isDirty, setIsDirty] = useState(false);
  const [shownId, setShownId] = useState(item.RiskIssueId);
  const [shownRowVer, setShownRowVer] = useState(item.RowVer);
  const serverKey = JSON.stringify([
    item.RiskIssueId,
    item.RowVer,
    item.DecisionId ?? null,
    item.DecisionSummary ?? "",
    toDateInput(item.DecisionDate),
    item.ApprovedBy ?? "",
  ]);
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (shownId !== item.RiskIssueId) {
    setShownId(item.RiskIssueId);
    setFromServerKey(serverKey);
    setShownRowVer(item.RowVer);
    setIsDirty(false);
    setError(null);
    setConflict(false);
    form.reset();
    setDecisionId(item.DecisionId ? String(item.DecisionId) : "");
    setDecisionSummary(item.DecisionSummary ?? "");
    setDecisionDate(toDateInput(item.DecisionDate));
    setApprovedBy(item.ApprovedBy ?? "");
  } else if (fromServerKey !== serverKey && !isDirty) {
    setFromServerKey(serverKey);
    setShownRowVer(item.RowVer);
    setError(null);
    setConflict(false);
    form.reset();
    setDecisionId(item.DecisionId ? String(item.DecisionId) : "");
    setDecisionSummary(item.DecisionSummary ?? "");
    setDecisionDate(toDateInput(item.DecisionDate));
    setApprovedBy(item.ApprovedBy ?? "");
  }

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const reload = () => {
    setIsDirty(false);
    onDirtyChange?.(false);
    setError(null);
    setConflict(false);
    form.reset();
    setFromServerKey(serverKey);
    setShownRowVer(item.RowVer);
    setDecisionId(item.DecisionId ? String(item.DecisionId) : "");
    setDecisionSummary(item.DecisionSummary ?? "");
    setDecisionDate(toDateInput(item.DecisionDate));
    setApprovedBy(item.ApprovedBy ?? "");
    router.refresh();
  };

  const shown = shownBoardDecision({ decisionId, decisionSummary, decisionDate, approvedBy }, item);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    setConflict(false);
    if (!form.validate(formEl)) {
      setError(errors.summaryTitle);
      return;
    }
    setError(null);
    const data = new FormData(formEl);
    startTransition(async () => {
      try {
        const result = await linkRiskIssueDecisionAction(data);
        if (result.ok) {
          setIsDirty(false);
          onDirtyChange?.(false);
          toast({ variant: "success", title: risksIssues.decisionSaved });
          announce(risksIssues.decisionSaved);
          router.refresh();
          notifySaved();
        } else {
          form.applyResult(result);
          setError(result.error.message);
          setConflict(result.error.code === "CONFLICT" || result.error.code === "NOT_FOUND");
          announce(result.error.message);
        }
      } catch {
        setError(errors.INTERNAL);
        announce(errors.INTERNAL);
      }
    });
  };

  return (
    <form
      noValidate
      onBlur={canEdit ? form.onBlur : undefined}
      onSubmit={onSubmit}
      data-testid="board-decision-form"
      className="flex flex-col gap-5"
    >
      <SectionHeading>{risksIssues.boardDecision}</SectionHeading>
      <p className="text-sm text-ink-muted">{risksIssues.boardDecisionHint}</p>
      <ErrorSummary message={error} />
      {conflict ? (
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={reload}
            data-testid="board-decision-reload"
          >
            {risksIssues.reload}
          </Button>
        </div>
      ) : null}

      <input type="hidden" name="riskIssueId" value={item.RiskIssueId} />
      <input type="hidden" name="rowVer" value={shownRowVer} />

      <fieldset disabled={!canEdit} className="flex flex-col gap-5">
        <Field label={risksIssues.decision} name="decisionId" errors={form.errors.decisionId}>
          <Select
            name="decisionId"
            value={shown.decisionId}
            onChange={(e) => {
              setDecisionId(e.target.value);
              setIsDirty(true);
            }}
          >
            <option value="">{risksIssues.decisionNone}</option>
            {decisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={risksIssues.decisionSummary}
          name="decisionSummary"
          errors={form.errors.decisionSummary}
        >
          <Textarea
            name="decisionSummary"
            rows={3}
            value={shown.decisionSummary}
            onChange={(e) => {
              setDecisionSummary(e.target.value);
              setIsDirty(true);
            }}
          />
        </Field>

        <Field
          label={risksIssues.decisionDate}
          name="decisionDate"
          errors={form.errors.decisionDate}
        >
          <Input
            type="date"
            name="decisionDate"
            value={shown.decisionDate}
            onChange={(e) => {
              setDecisionDate(e.target.value);
              setIsDirty(true);
            }}
          />
        </Field>

        <Field label={risksIssues.approvedBy} name="approvedBy" errors={form.errors.approvedBy}>
          <Input
            name="approvedBy"
            maxLength={255}
            value={shown.approvedBy}
            onChange={(e) => {
              setApprovedBy(e.target.value);
              setIsDirty(true);
            }}
          />
        </Field>
      </fieldset>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
          <Button type="submit" pending={pending} data-testid="board-decision-save">
            {risksIssues.logBoardDecision}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
