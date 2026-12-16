import {
  hasThreshold,
  isPercentRule,
  type EscalationRule,
  type EscalationRuleKind,
} from "../schemas/escalation";

/** What the settings show for one rule before it is saved. */
export interface RuleDraft {
  enabled: boolean;
  threshold: string;
}

/** Only the rules somebody has touched; every other one shows what is stored. */
export type RuleDrafts = Partial<Record<EscalationRuleKind, RuleDraft>>;

function storedDraft(rule: EscalationRule): RuleDraft {
  const threshold = isPercentRule(rule.ruleKind) ? rule.thresholdPct : rule.thresholdDays;
  return { enabled: rule.isEnabled, threshold: String(threshold ?? "") };
}

export function draftOf(rule: EscalationRule, drafts: RuleDrafts): RuleDraft {
  return drafts[rule.ruleKind] ?? storedDraft(rule);
}

/** The rules one Save has to send: a rule changed and changed back is not among them. */
export function changedRules(
  rules: readonly EscalationRule[],
  drafts: RuleDrafts,
): EscalationRule[] {
  return rules.filter((rule) => {
    const stored = storedDraft(rule);
    const draft = draftOf(rule, drafts);
    return draft.enabled !== stored.enabled || draft.threshold !== stored.threshold;
  });
}

export function withoutDrafts(
  drafts: RuleDrafts,
  saved: readonly EscalationRuleKind[],
): RuleDrafts {
  const left = { ...drafts };
  for (const kind of saved) delete left[kind];
  return left;
}

export function ruleInput(rule: EscalationRule, draft: RuleDraft) {
  const percent = isPercentRule(rule.ruleKind);
  const value = hasThreshold(rule.ruleKind) ? Number(draft.threshold) : null;
  return {
    projectId: rule.projectId,
    ruleKind: rule.ruleKind,
    isEnabled: draft.enabled,
    thresholdDays: percent ? null : value,
    thresholdPct: percent ? value : null,
    rowVer: rule.rowVer,
  };
}
