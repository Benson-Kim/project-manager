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
} from "../schemas/escalation";

const E = escalationsMessages;

function RuleRow({
  rule,
  canEdit,
  offered,
}: {
  rule: EscalationRule;
  canEdit: boolean;
  offered: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const percent = isPercentRule(rule.ruleKind);
  const withThreshold = hasThreshold(rule.ruleKind);
  const initialThreshold = String((percent ? rule.thresholdPct : rule.thresholdDays) ?? "");
  const [enabled, setEnabled] = useState(rule.isEnabled);
  const [threshold, setThreshold] = useState(initialThreshold);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const name = E.rules[rule.ruleKind];
  const dirty = enabled !== rule.isEnabled || threshold !== initialThreshold;
  const unit = percent ? E.percent : isLeadTimeRule(rule.ruleKind) ? E.daysBefore : E.daysAfter;

  function save() {
    setError(null);
    const value = Number(threshold);
    startTransition(async () => {
      const result = await upsertEscalationRuleAction({
        projectId: rule.projectId,
        ruleKind: rule.ruleKind,
        isEnabled: enabled,
        thresholdDays: withThreshold && !percent ? value : null,
        thresholdPct: withThreshold && percent ? value : null,
        rowVer: rule.rowVer,
      });
      if (!result.ok) {
        return setError(result.error.code === "CONFLICT" ? E.conflict : result.error.message);
      }
      toast({ variant: "success", title: E.saved });
      router.refresh();
      notifySaved();
    });
  }

  return (
    <li
      className="flex flex-wrap items-center gap-2 py-2"
      data-testid={`escalation-${rule.ruleKind}`}
    >
      <Switch
        label={name}
        checked={enabled}
        disabled={!canEdit || (!offered && !enabled)}
        onChange={(event) => setEnabled(event.target.checked)}
        className="min-w-48 flex-1"
      />
      {withThreshold ? (
        <label className="flex items-center gap-1 text-xs text-ink-muted">
          <span>{unit}</span>
          <Input
            type="number"
            inputMode={percent ? "decimal" : "numeric"}
            min={percent ? ESCALATION_PCT_MIN : 0}
            max={percent ? ESCALATION_PCT_MAX : ESCALATION_DAYS_MAX}
            step={percent ? "0.01" : "1"}
            value={threshold}
            disabled={!canEdit}
            onChange={(event) => setThreshold(event.target.value)}
            className="w-20"
          />
        </label>
      ) : null}
      {canEdit ? (
        <Button type="button" size="compact" disabled={!dirty} pending={pending} onClick={save}>
          {E.save}
        </Button>
      ) : null}
      {offered ? null : <p className="w-full text-xs text-ink-muted">{E.prince2Only}</p>}
      {error ? (
        <p className="w-full text-xs text-danger" role="alert">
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
  const shown = rules.filter((rule) => prince2 || rule.isEnabled || !needsPrince2(rule.ruleKind));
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
            key={`${rule.ruleKind}-${rule.rowVer ?? "new"}`}
            rule={rule}
            canEdit={canEdit}
            offered={prince2 || !needsPrince2(rule.ruleKind)}
          />
        ))}
      </ul>
    </Panel>
  );
}
