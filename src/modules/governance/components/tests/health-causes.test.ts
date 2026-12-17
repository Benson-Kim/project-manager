import { describe, expect, it, vi } from "vitest";

vi.mock("../../actions", () => ({ listHealthCausesAction: vi.fn() }));

import { governance } from "@/lib/messages/governance";
import { causeLinks } from "../health-causes";
import { healthCauseSchema } from "../../schemas/portfolio";

const cause = (fields: object) =>
  healthCauseSchema.parse({
    Cause: "overdue-item",
    Rag: "Amber",
    CauseCount: 1,
    RecordId: 9,
    RecordTitle: "Foundations",
    RecordDate: new Date("2026-12-01T00:00:00Z"),
    BurnPct: null,
    ActualSpent: null,
    AuthorisedBudget: null,
    CharterEstimateBudget: null,
    WbsTotalBudget: null,
    CurrencyCode: null,
    ...fields,
  });

describe("causeLinks", () => {
  it.each([
    [{ Cause: "overdue-item" }, "/projects/4/deliverables?d=9"],
    [{ Cause: "overdue-milestone", Rag: "Red" }, "/projects/4/deliverables?d=9"],
    [{ Cause: "high-risk" }, "/projects/4/risks-issues?id=9"],
    [{ Cause: "report-red", Rag: "Red" }, "/projects/4/governance/reports/9"],
    [{ Cause: "over-budget", Rag: "Red", BurnPct: 120 }, "/projects/4/financials/9"],
    [{ Cause: "high-burn", RecordId: null, BurnPct: 95 }, "/projects/4/financials"],
  ])("opens the record behind %j", (fields, href) => {
    expect(causeLinks(4, cause(fields)).map((l) => l.href)).toEqual([href]);
  });

  it("shows each budget that differs with the place it is kept, and none that is not known", () => {
    const drift = { Cause: "budget-drift", CharterEstimateBudget: 100, AuthorisedBudget: 200 };
    expect(causeLinks(4, cause(drift)).map((l) => l.title)).toEqual([
      governance.causes.charter,
      governance.causes.authorised,
    ]);
  });
});
