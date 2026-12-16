"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/form/inputs";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { escalations as escalationsMessages } from "@/lib/messages/projects";
import { upsertEscalationRuleAction } from "../actions";
import {
  ESCALATION_DAYS_MAX,
  ESCALATION_PCT_MAX,
  ESCALATION_PCT_MIN,
  hasThreshold,
  isLeadTimeRule,
  isPercentRule,
  needsPrince2,
  type EscalationRule,
  type EscalationRuleKind,
} from "../schemas/escalation";
import {
  changedRules,
  draftOf,
  ruleInput,
  withoutDrafts,
  type RuleDraft,
  type RuleDrafts,
} from "./rule-drafts";

const E = escalationsMessages;

function RuleRow({
  rule,
  draft,
  error,
  canEdit,
  offered,
  onChange,
}: {
  rule: EscalationRule;
  draft: RuleDraft;
  error?: string;
  canEdit: boolean;
  offered: boolean;
  onChange: (change: Partial<RuleDraft>) => void;
}) {
  const percent = isPercentRule(rule.ruleKind);
  const unit = percent ? E.percent : isLeadTimeRule(rule.ruleKind) ? E.daysBefore : E.daysAfter;
  return (
    <li
      className="grid items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_14rem]"
      data-testid={`escalation-${rule.ruleKind}`}
    >
      <Switch
        label={E.rules[rule.ruleKind]}
        checked={draft.enabled}
        disabled={!canEdit || (!offered && !draft.enabled)}
        onChange={(event) => onChange({ enabled: event.target.checked })}
      />
      {hasThreshold(rule.ruleKind) ? (
        <label className="flex items-center justify-between gap-2 text-xs text-ink-muted">
          <span>{unit}</span>
          <Input
            type="number"
            inputMode={percent ? "decimal" : "numeric"}
            min={percent ? ESCALATION_PCT_MIN : 0}
            max={percent ? ESCALATION_PCT_MAX : ESCALATION_DAYS_MAX}
            step={percent ? "0.01" : "1"}
            value={draft.threshold}
            disabled={!canEdit}
            onChange={(event) => onChange({ threshold: event.target.value })}
            className="w-20 shrink-0"
          />
        </label>
      ) : null}
      {offered ? null : <p className="text-xs text-ink-muted sm:col-span-full">{E.prince2Only}</p>}
      {error ? (
        <p className="text-xs text-danger sm:col-span-full" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

/**
 * The project's escalation settings: every rule, on or off, with its threshold. A PRINCE2-only rule
 * shows on another project only while it is still on, so it can be switched off.
 */
export function EscalationRulesPanel({
  rules,
  canEdit,
  prince2,
}: {
  rules: readonly EscalationRule[];
  canEdit: boolean;
  prince2: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<RuleDrafts>({});
  const [errors, setErrors] = useState<Partial<Record<EscalationRuleKind, string>>>({});
  const [pending, startTransition] = useTransition();
  const changed = changedRules(rules, drafts);
  const shown = rules.filter((rule) => prince2 || rule.isEnabled || !needsPrince2(rule.ruleKind));

  function save() {
    setErrors({});
    startTransition(async () => {
      const saved: EscalationRuleKind[] = [];
      const failed: Partial<Record<EscalationRuleKind, string>> = {};
      for (const rule of changed) {
        const result = await upsertEscalationRuleAction(ruleInput(rule, draftOf(rule, drafts)));
        if (result.ok) saved.push(rule.ruleKind);
        else
          failed[rule.ruleKind] =
            result.error.code === "CONFLICT" ? E.conflict : result.error.message;
      }
      if (saved.length > 0) notifySaved();
      if (saved.length === changed.length) toast({ variant: "success", title: E.saved });
      startTransition(() => {
        setErrors(failed);
        if (saved.length === 0) return;
        setDrafts((now) => withoutDrafts(now, saved));
        router.refresh();
      });
    });
  }

  return (
    <Panel
      id="escalation-rules"
      title={E.heading}
      collapsible
      defaultOpen={false}
      testId="escalation-rules"
    >
      <p className="text-sm text-ink-muted">{canEdit ? E.intro : E.readOnly}</p>
      <ul className="mt-2 divide-y divide-line">
        {shown.map((rule) => (
          <RuleRow
            key={rule.ruleKind}
            rule={rule}
            draft={draftOf(rule, drafts)}
            error={errors[rule.ruleKind]}
            canEdit={canEdit && !pending}
            onChange={(change) =>
              setDrafts((now) => ({
                ...now,
                [rule.ruleKind]: { ...draftOf(rule, now), ...change },
              }))
            }
            offered={prince2 || !needsPrince2(rule.ruleKind)}
          />
        ))}
      </ul>
      {canEdit ? (
        <div className="flex justify-end">
          <Button
            type="button"
            disabled={changed.length === 0}
            pending={pending}
            onClick={save}
            data-testid="escalation-save"
          >
            {E.save}
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
