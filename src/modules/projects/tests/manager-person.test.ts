import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
  createProjectAction: vi.fn(),
  updateProjectAction: (input: FormValues) => update(input) as Promise<unknown>,
}));

import {
  ManagerLine,
  ManagerName,
  projectColumns,
  saveProjectCell,
} from "../components/projects-view";
import { updateProject } from "../repository/projects";
import { projectListRowSchema, projectRowSchema, type ProjectListRow } from "../schemas/project";
import { updateProjectFormSchema } from "../schemas/project-form";

/** A row as usp_Project_List returns it: all three roles linked from the directory. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    ProjectId: 2,
    ProjectName: "Depot upgrade",
    ProjectManager: null,
    BusinessAnalyst: null,
    ProjectDocs: null,
    ProjectSponsor: null,
    ProjectManagerPersonId: 7,
    BusinessAnalystPersonId: 8,
    ProjectSponsorPersonId: 9,
    ProjectManagerPersonName: "Jane Doe",
    BusinessAnalystPersonName: "Sam Lee",
    ProjectSponsorPersonName: "Ana Ruiz",
    DateOfProject: null,
    ProblemStatement: null,
    CurrentState: null,
    FutureState: null,
    UserImpact: null,
    Mandate: null,
    ProjectStatusCom: null,
    ExistBusMod: null,
    A1: false,
    DA: false,
    DAS: false,
    DO: false,
    FinancingSource: null,
    FinancingCost: null,
    RecurrentCost: null,
    PurchaseEquipment: false,
    EquipmentNotes: null,
    StartDate: null,
    EndDate: null,
    SimilarProject: false,
    ProjectPriority: null,
    EstimatedCompletionDate: null,
    ProjectStatus: "Active",
    ProjectPhase: null,
    RiskLevel: null,
    PoRequisitionStatus: null,
    RequisitionStatus: null,
    DoNothing: null,
    AlternativeSolutions: null,
    ExpectedBenefits: null,
    SuccessMetrics: null,
    EstimatedRoi: null,
    ProjectScope: null,
    KeyDependencies: null,
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "12",
    TotalCount: 1,
    ActorAccess: "Manager",
    ...overrides,
  };
}

const listItem = (overrides: Record<string, unknown> = {}): ProjectListRow =>
  projectListRowSchema.parse(dbRow(overrides));
const typedOnly = {
  ProjectManager: "Interim lead",
  ProjectManagerPersonId: null,
  ProjectManagerPersonName: null,
};

const managerColumn = projectColumns.find((column) => column.key === "ProjectManager")!;
const html = (node: React.ReactNode) => renderToStaticMarkup(createElement("div", null, node));

/** What the repository hands usp_Project_Update for the payload a cell edit sent. */
async function procPeople(payload: FormValues) {
  execProc.mockResolvedValueOnce([dbRow()]);
  await updateProject(updateProjectFormSchema.parse(payload), 1);
  const params = execProc.mock.calls.at(-1)![1] as Record<string, unknown>;
  return {
    ProjectManager: params.ProjectManager,
    ProjectManagerPersonId: params.ProjectManagerPersonId,
    BusinessAnalystPersonId: params.BusinessAnalystPersonId,
    ProjectSponsorPersonId: params.ProjectSponsorPersonId,
  };
}

const sent = () => update.mock.calls.at(-1)![0] as FormValues;
const othersKept = { BusinessAnalystPersonId: 8, ProjectSponsorPersonId: 9 };

beforeEach(() => {
  execProc.mockReset();
  update.mockReset();
  update.mockImplementation(() =>
    Promise.resolve({ ok: true, data: projectRowSchema.parse(dbRow()) }),
  );
});

describe("project manager: the linked person's name", () => {
  it("the row schemas keep the three names the procs return", () => {
    const row = projectRowSchema.parse(dbRow());
    expect(row.ProjectManagerPersonName).toBe("Jane Doe");
    expect(row.BusinessAnalystPersonName).toBe("Sam Lee");
    expect(row.ProjectSponsorPersonName).toBe("Ana Ruiz");
    expect(listItem().ProjectManagerPersonName).toBe("Jane Doe");
  });

  it("the list cell and the card show the linked person, else the typed name", () => {
    expect(html(managerColumn.render(listItem()))).toContain("Jane Doe");
    expect(managerColumn.edit!.value(listItem())).toBe("Jane Doe");
    expect(html(managerColumn.render(listItem(typedOnly)))).toContain("Interim lead");
    expect(html(createElement(ManagerLine, { row: listItem() }))).toContain("Jane Doe");
    expect(html(createElement(ManagerLine, { row: listItem(typedOnly) }))).toContain(
      "Interim lead",
    );
  });

  it("shows a dash in the list and nothing on the card when nobody is named", () => {
    const nobody = listItem({ ...typedOnly, ProjectManager: null });
    expect(html(createElement(ManagerName, { row: nobody }))).toContain("—");
    expect(renderToStaticMarkup(createElement(ManagerLine, { row: nobody }))).toBe("");
  });

  it("renders a name as text, never as markup", () => {
    const row = listItem({ ProjectManagerPersonName: "<img src=x onerror=alert(1)>" });
    expect(html(createElement(ManagerName, { row }))).toContain("&lt;img src=x");
    expect(html(createElement(ManagerName, { row }))).not.toContain("<img");
  });
});

describe("project manager: list cell edits keep the link unless it is changed", () => {
  it("editing another cell keeps all three person links", async () => {
    await saveProjectCell(listItem(), "projectStatus", "On hold");
    expect(await procPeople(sent())).toEqual({
      ProjectManager: null,
      ProjectManagerPersonId: 7,
      ...othersKept,
    });
  });

  it("leaving the cell with the shown name sends the link, not the name", async () => {
    await saveProjectCell(listItem(), "projectManager", "Jane Doe");
    expect(await procPeople(sent())).toEqual({
      ProjectManager: null,
      ProjectManagerPersonId: 7,
      ...othersKept,
    });
  });

  it("typing a different name replaces the manager link only", async () => {
    await saveProjectCell(listItem(), "projectManager", "Interim lead");
    expect(await procPeople(sent())).toEqual({
      ProjectManager: "Interim lead",
      ProjectManagerPersonId: null,
      ...othersKept,
    });
  });

  it("clearing the cell clears both manager fields only", async () => {
    await saveProjectCell(listItem(), "projectManager", "");
    expect(await procPeople(sent())).toEqual({
      ProjectManager: null,
      ProjectManagerPersonId: null,
      ...othersKept,
    });
  });
});
