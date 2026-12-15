import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const evaluateEscalations = vi.hoisted(() => vi.fn());
vi.mock("../repository/escalations", () => ({ evaluateEscalations }));

import {
  ESCALATION_INTERVAL_MS,
  evaluateEscalationsWhenDue,
  resetEscalationSchedule,
} from "../evaluate-when-due";
import {
  ESCALATION_RULE_KINDS,
  escalationAlertHref,
  upsertEscalationRuleInput,
} from "../schemas/escalation";

describe("escalation rules input", () => {
  const base = { projectId: 9, isEnabled: true, rowVer: null };

  it("takes a percentage only for the budget rule and days only for the others", () => {
    expect(
      upsertEscalationRuleInput.safeParse({
        ...base,
        ruleKind: "budget_threshold",
        thresholdPct: 90,
        thresholdDays: null,
      }).success,
    ).toBe(true);
    expect(
      upsertEscalationRuleInput.safeParse({
        ...base,
        ruleKind: "budget_threshold",
        thresholdPct: null,
        thresholdDays: 3,
      }).success,
    ).toBe(false);
    expect(
      upsertEscalationRuleInput.safeParse({
        ...base,
        ruleKind: "deliverable_due_soon",
        thresholdPct: null,
        thresholdDays: 3,
      }).success,
    ).toBe(true);
    expect(
      upsertEscalationRuleInput.safeParse({
        ...base,
        ruleKind: "deliverable_due_soon",
        thresholdPct: 50,
        thresholdDays: null,
      }).success,
    ).toBe(false);
  });

  it("refuses an unknown kind, an out-of-range threshold and extra fields", () => {
    const ok = { ...base, ruleKind: "milestone_overdue", thresholdPct: null, thresholdDays: 0 };
    expect(upsertEscalationRuleInput.safeParse({ ...ok, ruleKind: "anything" }).success).toBe(
      false,
    );
    expect(upsertEscalationRuleInput.safeParse({ ...ok, thresholdDays: 366 }).success).toBe(false);
    expect(upsertEscalationRuleInput.safeParse({ ...ok, thresholdDays: -1 }).success).toBe(false);
    expect(upsertEscalationRuleInput.safeParse({ ...ok, actorUserId: 1 }).success).toBe(false);
  });

  it("has a label for every rule kind", async () => {
    const { messages } = await import("@/lib/messages");
    for (const kind of ESCALATION_RULE_KINDS) expect(messages.escalations.rules[kind]).toBeTruthy();
  });
});

describe("escalationAlertHref", () => {
  it("opens the raising record inside its own project", () => {
    expect(
      escalationAlertHref({ projectId: 9, entityName: "key-deliverable", entityId: 5 }),
    ).toMatch(/^\/projects\/9\/deliverables\?d=5$/);
    expect(escalationAlertHref({ projectId: 9, entityName: "risk-issue", entityId: 2 })).toMatch(
      /^\/projects\/9\/risks-issues/,
    );
    expect(escalationAlertHref({ projectId: 9, entityName: "unknown", entityId: 2 })).toBe(
      "/projects/9",
    );
  });
});

describe("evaluateEscalationsWhenDue", () => {
  beforeEach(() => {
    resetEscalationSchedule();
    evaluateEscalations.mockReset();
    evaluateEscalations.mockResolvedValue(0);
  });
  afterEach(() => vi.restoreAllMocks());

  it("runs at most once per interval and never twice at once", async () => {
    const start = 1_000_000;
    await Promise.all([evaluateEscalationsWhenDue(start), evaluateEscalationsWhenDue(start)]);
    expect(evaluateEscalations).toHaveBeenCalledTimes(1);
    await evaluateEscalationsWhenDue(start + ESCALATION_INTERVAL_MS - 1);
    expect(evaluateEscalations).toHaveBeenCalledTimes(1);
    await evaluateEscalationsWhenDue(start + ESCALATION_INTERVAL_MS);
    expect(evaluateEscalations).toHaveBeenCalledTimes(2);
  });

  it("logs a failure and never throws to its caller", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    evaluateEscalations.mockRejectedValue(new Error("down"));
    await expect(evaluateEscalationsWhenDue(5)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
