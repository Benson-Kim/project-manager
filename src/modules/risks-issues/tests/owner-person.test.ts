import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/lib/rich-text/sanitize";
import type { FormValues } from "@/components/ui/data-view/datasheet";

vi.mock("@/lib/auth/provider", () => ({ auth: {} }));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

const update = vi.fn();
vi.mock("../actions", () => ({
  createRiskIssueAction: vi.fn(),
  deleteRiskIssueAction: vi.fn(),
  updateRiskIssueAction: (input: FormValues) => update(input) as Promise<unknown>,
}));

import {
  riskIssueColumns,
  saveRiskIssueCell,
  type RiskIssueListItem,
} from "../components/risks-issues-view";
import { updateRiskIssue } from "../repository/risk-issues";
import { riskIssueListRowSchema, riskIssueRowSchema } from "../schemas/risk-issue";
import { RISK_ISSUE_OWNER, updateRiskIssueFormSchema } from "../schemas/risk-issue-form";

/** A row as usp_RiskIssue_List returns it: linked to Jane Doe, no typed owner. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    RiskIssueId: 11,
    ProjectId: 2,
    Description: "<p>The vendor may be late</p>",
    Category: "Risk",
    DateIdentified: null,
    Status: "Open",
    Priority: null,
    Impact: null,
    Probability: null,
    MitigationPlan: null,
    Owner: null,
    OwnerPersonId: 7,
    OwnerPersonName: "Jane Doe",
    DueDate: null,
    IssueType: null,
    RaisedBy: null,
    ReportAuthor: null,
    Severity: null,
    ImpactAnalysis: null,
    Recommendation: null,
    AffectedDeliverableId: null,
    ClosureDate: null,
    FormalReportRequired: false,
    DecisionId: null,
    DecisionSummary: null,
    DecisionDate: null,
    ApprovedBy: null,
    VisibilityScope: "Shared",
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "5",
    TotalCount: 1,
    ActorAccess: "Manager",
    ...overrides,
  };
}

const view = { html: null, node: null };
const listItem = (overrides: Record<string, unknown> = {}): RiskIssueListItem => ({
  ...riskIssueListRowSchema.parse(dbRow(overrides)),
  views: { Description: view, MitigationPlan: view },
});
const typedOnly = { Owner: "Site foreman", OwnerPersonId: null, OwnerPersonName: null };

const ownerColumn = riskIssueColumns.find((column) => column.key === "Owner")!;

/** What the repository hands usp_RiskIssue_Update for the payload a cell edit sent. */
async function procPair(payload: FormValues) {
  execProc.mockResolvedValueOnce([dbRow()]);
  await updateRiskIssue(updateRiskIssueFormSchema.parse(payload), 1);
  const params = execProc.mock.calls.at(-1)![1] as Record<string, unknown>;
  return { Owner: params.Owner, OwnerPersonId: params.OwnerPersonId };
}

const sent = () => update.mock.calls.at(-1)![0] as FormValues;

beforeEach(() => {
  execProc.mockReset();
  update.mockReset();
  update.mockImplementation(() =>
    Promise.resolve({ ok: true, data: riskIssueRowSchema.parse(dbRow()) }),
  );
});

describe("risk owner: the linked person's name", () => {
  it("the row schemas keep the name the procs return", () => {
    expect(riskIssueRowSchema.parse(dbRow()).OwnerPersonName).toBe("Jane Doe");
    expect(riskIssueListRowSchema.parse(dbRow()).OwnerPersonName).toBe("Jane Doe");
    expect(riskIssueRowSchema.parse(dbRow({ OwnerPersonName: undefined })).OwnerPersonName).toBe(
      undefined,
    );
  });

  it("the Owner cell shows the linked person, and a typed owner when there is no link", () => {
    expect(ownerColumn.render(listItem())).toBe("Jane Doe");
    expect(ownerColumn.edit!.value(listItem())).toBe("Jane Doe");
    expect(ownerColumn.render(listItem(typedOnly))).toBe("Site foreman");
    expect(ownerColumn.edit!.value(listItem(typedOnly))).toBe("Site foreman");
  });

  it("a person who has since left still shows by name", () => {
    expect(RISK_ISSUE_OWNER.label(listItem({ OwnerPersonName: "Former Colleague" }))).toBe(
      "Former Colleague",
    );
  });
});

describe("risk owner: list cell edits keep the link unless the owner is changed", () => {
  it("editing another cell keeps the person link", async () => {
    await saveRiskIssueCell(listItem(), "status", "Closed");
    expect(sent()).toMatchObject({ status: "Closed", owner: "", ownerPersonId: "7" });
    expect(await procPair(sent())).toEqual({ Owner: null, OwnerPersonId: 7 });
  });

  it("leaving the Owner cell with the shown name sends the link, not the name", async () => {
    await saveRiskIssueCell(listItem(), "owner", "Jane Doe");
    expect(await procPair(sent())).toEqual({ Owner: null, OwnerPersonId: 7 });
  });

  it("typing a different name replaces the link", async () => {
    await saveRiskIssueCell(listItem(), "owner", "Contractor");
    expect(await procPair(sent())).toEqual({ Owner: "Contractor", OwnerPersonId: null });
  });

  it("clearing the cell clears both", async () => {
    await saveRiskIssueCell(listItem(), "owner", "");
    expect(await procPair(sent())).toEqual({ Owner: null, OwnerPersonId: null });
  });

  it("a typed owner stays typed when another cell is edited", async () => {
    await saveRiskIssueCell(listItem(typedOnly), "status", "Closed");
    expect(await procPair(sent())).toEqual({ Owner: "Site foreman", OwnerPersonId: null });
  });
});
