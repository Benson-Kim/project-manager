import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../actions", () => ({ listHealthCausesAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { governance } from "@/lib/messages/governance";
import { causeLinks, HealthCauses } from "../health-causes";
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
    [{ Cause: "over-budget", Rag: "Red", BurnPct: 120 }, "/projects/4/financials/monitoring?f=9"],
    [{ Cause: "high-burn", RecordId: null, BurnPct: 95 }, "/projects/4/financials/monitoring"],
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

  it.each([
    { Cause: "over-budget", Rag: "Red", BurnPct: 115 },
    { Cause: "high-burn", Rag: "Amber", BurnPct: 95 },
  ])("sends $Cause at $BurnPct percent to the invoices", (fields) => {
    expect(causeLinks(4, cause(fields))[0]!.href).toBe("/projects/4/financials/monitoring?f=9");
  });

  it("says where one financial cannot be named that there is one to choose", () => {
    const [spent] = causeLinks(4, cause({ Cause: "high-burn", RecordId: null, BurnPct: 95 }));
    expect(spent!.detail).toBe(governance.causes.chooseFinancial);
    const drift = causeLinks(
      4,
      cause({ Cause: "budget-drift", RecordId: null, AuthorisedBudget: 200, WbsTotalBudget: 90 }),
    );
    expect(drift[0]!.href).toBe("/projects/4/financials");
    expect(drift[0]!.detail).toContain(governance.causes.chooseFinancial);
    expect(drift[1]!.detail).not.toContain(governance.causes.chooseFinancial);
  });

  it("opens the charter estimate at its own field", () => {
    const [charter] = causeLinks(4, cause({ Cause: "budget-drift", CharterEstimateBudget: 100 }));
    expect(charter!.href).toBe("/projects/4#charter-estimate");
  });

  it("names a report by its type and number", () => {
    const red = cause({ Cause: "report-red", Rag: "Red", RecordTitle: null });
    const title = (number: string | null) => causeLinks(4, red, { type: "PSR", number })[0]!.title;
    expect(title("PSR-003")).toBe(`${governance.reports.types.PSR} PSR-003`);
    expect(title(null)).toBe(governance.reports.types.PSR);
  });
});

describe("HealthCauses", () => {
  it("opens why a project that is not rated has no colour", () => {
    const html = renderToStaticMarkup(
      React.createElement(HealthCauses, { projectId: 4, projectName: "Bridge", rag: null }),
    );
    expect(html).toContain(`aria-label="${governance.causes.openUnrated("Bridge")}"`);
    expect(html).toContain(governance.rag.notRated);
  });
});
