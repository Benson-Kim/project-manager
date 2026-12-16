"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { useToast } from "@/components/ui/toast";
import { toDateInput } from "@/lib/format";
import { messages } from "@/lib/messages";
import { notifySaved } from "@/lib/cross-window";
import { linkRiskIssueDecisionAction } from "../actions";
import type { RiskIssueRow } from "../schemas/risk-issue";

/**
 * What the board decided on one issue — its own form and its own action
 * (usp_RiskIssue_LinkDecision), kept apart from the record's own fields: saving
 * the issue never restates the decision, and recording the decision never
 * rewrites the issue. Choosing no decision clears the three fields with it.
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
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [decisionId, setDecisionId] = useState(item.DecisionId ? String(item.DecisionId) : "");
  const [decisionSummary, setDecisionSummary] = useState(item.DecisionSummary ?? "");
  const [decisionDate, setDecisionDate] = useState(toDateInput(item.DecisionDate));
  const [approvedBy, setApprovedBy] = useState(item.ApprovedBy ?? "");
  const [isDirty, setIsDirty] = useState(false);
  const serverKey = JSON.stringify([
    item.RiskIssueId,
    item.RowVer,
    item.DecisionId ?? null,
    item.DecisionSummary ?? "",
    toDateInput(item.DecisionDate),
    item.ApprovedBy ?? "",
  ]);
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (fromServerKey !== serverKey && !isDirty) {
    setFromServerKey(serverKey);
    setDecisionId(item.DecisionId ? String(item.DecisionId) : "");
    setDecisionSummary(item.DecisionSummary ?? "");
    setDecisionDate(toDateInput(item.DecisionDate));
    setApprovedBy(item.ApprovedBy ?? "");
  }

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      try {
        const result = await linkRiskIssueDecisionAction(data);
        if (result.ok) {
          setIsDirty(false);
          toast({ variant: "success", title: messages.risksIssues.decisionSaved });
          announce(messages.risksIssues.decisionSaved);
          router.refresh();
          notifySaved();
        } else {
          setError(result.error.message);
          announce(result.error.message);
        }
      } catch {
        setError(messages.errors.INTERNAL);
        announce(messages.errors.INTERNAL);
      }
    });
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      data-testid="board-decision-form"
      className="flex flex-col gap-5"
    >
      <SectionHeading>{messages.risksIssues.boardDecision}</SectionHeading>
      <p className="text-sm text-ink-muted">{messages.risksIssues.boardDecisionHint}</p>
      <ErrorSummary message={error} />

      <input type="hidden" name="riskIssueId" value={item.RiskIssueId} />
      <input type="hidden" name="rowVer" value={item.RowVer} />

      <fieldset disabled={!canEdit} className="flex flex-col gap-5">
        <Field label={messages.risksIssues.decision} name="decisionId">
          <Select
            name="decisionId"
            value={decisionId}
            onChange={(e) => {
              setDecisionId(e.target.value);
              setIsDirty(true);
            }}
          >
            <option value="">{messages.risksIssues.decisionNone}</option>
            {decisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </Select>
        </Field>

        <Field label={messages.risksIssues.decisionSummary} name="decisionSummary">
          <Textarea
            name="decisionSummary"
            rows={3}
            value={decisionSummary}
            onChange={(e) => {
              setDecisionSummary(e.target.value);
              setIsDirty(true);
            }}
          />
        </Field>

        <Field label={messages.risksIssues.decisionDate} name="decisionDate">
          <Input
            type="date"
            name="decisionDate"
            value={decisionDate}
            onChange={(e) => {
              setDecisionDate(e.target.value);
              setIsDirty(true);
            }}
          />
        </Field>

        <Field label={messages.risksIssues.approvedBy} name="approvedBy">
          <Input
            name="approvedBy"
            maxLength={255}
            value={approvedBy}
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
            {messages.risksIssues.logBoardDecision}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
