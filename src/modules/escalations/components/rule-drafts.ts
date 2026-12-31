import {
  hasThreshold,
  isPercentRule,
  type EscalationRule,
  type EscalationRuleKind,
} from "../schemas/escalation";
import { editRowVer, sameBy } from "@/lib/edit-row-version";

/** What the settings show for one rule before it is saved. */
export interface RuleDraft {
  enabled: boolean;
  threshold: string;
  /** The rule as it was when it was first touched. */
  base?: EscalationRule;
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

const sameStored = sameBy(storedDraft);

export function withChange(
  drafts: RuleDrafts,
  rule: EscalationRule,
  change: Partial<Pick<RuleDraft, "enabled" | "threshold">>,
): RuleDrafts {
  const base = drafts[rule.ruleKind]?.base ?? rule;
  return { ...drafts, [rule.ruleKind]: { ...draftOf(rule, drafts), ...change, base } };
}

/** The rules one Save has to send: a rule changed and changed back is not among them. */
export function changedRules(
  rules: readonly EscalationRule[],
  drafts: RuleDrafts,
): EscalationRule[] {
  return rules.filter((rule) => {
    const draft = draftOf(rule, drafts);
    const differs = (from: RuleDraft) =>
      draft.enabled !== from.enabled || draft.threshold !== from.threshold;
    return differs(storedDraft(rule)) && differs(storedDraft(draft.base ?? rule));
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
    rowVer: editRowVer(draft.base ?? rule, rule, sameStored),
  };
}
