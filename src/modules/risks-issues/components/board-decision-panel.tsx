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
import { PersonPicker } from "@/modules/people/components/person-picker";
import { linkRiskIssueDecisionAction } from "../actions";
import { chooseBoardDecision, savedBoardDecision } from "../schemas/board-decision-form";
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
  const [values, setValues] = useState(() => savedBoardDecision(item));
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
    setValues(savedBoardDecision(item));
  } else if (fromServerKey !== serverKey && !isDirty) {
    setFromServerKey(serverKey);
    setShownRowVer(item.RowVer);
    setError(null);
    setConflict(false);
    form.reset();
    setValues(savedBoardDecision(item));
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
    setValues(savedBoardDecision(item));
    router.refresh();
  };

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
            value={values.decisionId}
            onChange={(e) => {
              const decisionId = e.target.value;
              setValues((prev) => chooseBoardDecision(prev, decisionId, item));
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
            value={values.decisionSummary}
            onChange={(e) => {
              const decisionSummary = e.target.value;
              setValues((prev) => ({ ...prev, decisionSummary }));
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
            value={values.decisionDate}
            onChange={(e) => {
              const decisionDate = e.target.value;
              setValues((prev) => ({ ...prev, decisionDate }));
              setIsDirty(true);
            }}
          />
        </Field>

        <Field label={risksIssues.approvedBy} name="approvedBy" errors={form.errors.approvedBy}>
          <PersonPicker
            key={`${fromServerKey}:${values.decisionId}`}
            personIdName="approvedByPersonId"
            textName="approvedBy"
            defaultPersonId={
              values.approvedBy === (item.ApprovedBy ?? "") ? item.ApprovedByPersonId : null
            }
            defaultPersonName={values.approvedBy}
            defaultText={values.approvedBy}
            keepName
            onValue={(approvedBy) => {
              setValues((prev) => ({ ...prev, approvedBy }));
              setIsDirty(true);
            }}
          />
        </Field>
      </fieldset>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2 py-2">
          <Button type="submit" pending={pending} data-testid="board-decision-save">
            {risksIssues.logBoardDecision}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
