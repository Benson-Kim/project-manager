import { describe, expect, it } from "vitest";
import {
  changedRules,
  draftOf,
  ruleInput,
  withChange,
  withoutDrafts,
} from "../components/rule-drafts";
import type { EscalationRule } from "../schemas/escalation";

const rule = (over: Partial<EscalationRule>): EscalationRule =>
  ({
    escalationRuleId: 1,
    projectId: 2,
    ruleKind: "risk_overdue",
    isEnabled: true,
    thresholdDays: 3,
    thresholdPct: null,
    rowVer: 5,
    ...over,
  }) as EscalationRule;

const RULES = [
  rule({}),
  rule({ ruleKind: "budget_threshold", thresholdDays: null, thresholdPct: 80 }),
  rule({ ruleKind: "stage_outside_tolerance", thresholdDays: null, isEnabled: false }),
];

describe("one save for a project's escalations", () => {
  it("sends only the rules that differ from what is stored", () => {
    expect(changedRules(RULES, {})).toEqual([]);
    const changedBack = { risk_overdue: { enabled: true, threshold: "3" } };
    expect(changedRules(RULES, changedBack)).toEqual([]);
    const drafts = { budget_threshold: { enabled: true, threshold: "90" } };
    expect(changedRules(RULES, drafts)).toEqual([RULES[1]]);
  });

  it("sends a percentage, a number of days or neither, as the rule needs", () => {
    const sent = (index: number, threshold: string) =>
      ruleInput(RULES[index]!, { enabled: true, threshold });
    expect(sent(0, "7")).toMatchObject({ thresholdDays: 7, thresholdPct: null, rowVer: 5 });
    expect(sent(1, "90")).toMatchObject({ thresholdDays: null, thresholdPct: 90 });
    expect(sent(2, "")).toMatchObject({ thresholdDays: null, thresholdPct: null });
  });

  it("names the version a rule was touched at once someone else changed it", () => {
    const drafts = withChange({}, RULES[0]!, { threshold: "7" });
    const theirs = rule({ thresholdDays: 10, rowVer: 8 });
    const unrelated = rule({ rowVer: 8 });
    expect(ruleInput(theirs, draftOf(theirs, drafts)).rowVer).toBe(5);
    expect(ruleInput(unrelated, draftOf(unrelated, drafts)).rowVer).toBe(8);
  });

  it("sends nothing for a rule put back as it was when touched", () => {
    const drafts = withChange(withChange({}, RULES[0]!, { threshold: "7" }), RULES[0]!, {
      threshold: "3",
    });
    expect(changedRules([rule({ thresholdDays: 10, rowVer: 8 })], drafts)).toEqual([]);
  });

  it("keeps what was typed for a rule that could not be saved", () => {
    const drafts = {
      risk_overdue: { enabled: false, threshold: "3" },
      budget_threshold: { enabled: true, threshold: "999" },
    };
    const left = withoutDrafts(drafts, ["risk_overdue"]);
    expect(draftOf(RULES[0]!, left)).toEqual({ enabled: true, threshold: "3" });
    expect(draftOf(RULES[1]!, left).threshold).toBe("999");
  });
});
