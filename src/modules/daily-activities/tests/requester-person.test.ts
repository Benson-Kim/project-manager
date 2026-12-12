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
  createDailyActivityAction: vi.fn(),
  updateDailyActivityAction: (input: FormValues) => update(input) as Promise<unknown>,
}));

import {
  buildColumns,
  RequesterLine,
  saveDailyActivityCell,
  type DailyActivityListItem,
} from "../components/daily-activities-view";
import { updateDailyActivity } from "../repository/daily-activities";
import { dailyActivityListRowSchema, dailyActivityRowSchema } from "../schemas/daily-activity";
import { updateDailyActivityFormSchema } from "../schemas/daily-activity-form";

/** A row as usp_DailyActivity_List returns it: both people linked from the directory. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    DailyActivityId: 31,
    ProjectId: 2,
    ActivityStatusId: null,
    ActivityStatus: null,
    Requester: null,
    RequesterPersonId: 7,
    RequesterPersonName: "Jane Doe",
    Task: "Check the invoice",
    MyActivity: null,
    ActivityDate: null,
    Comments: null,
    RequestDate: null,
    Status: null,
    CompleteDate: null,
    ContactMethod: null,
    TimeSpent: null,
    AssignedTo: null,
    AssignedToPersonId: 8,
    AssignedToPersonName: "Sam Lee",
    TaskType: null,
    Progress: null,
    KeyDeliverableId: null,
    BoardCardId: null,
    FinancialLineId: null,
    IsBillable: false,
    HourlyRateSnapshot: null,
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "4",
    ProjectName: "Depot",
    TotalCount: 1,
    ActorAccess: "Manager",
    CustomCellsJson: null,
    ...overrides,
  };
}

const view = { html: null, node: null };
const listItem = (overrides: Record<string, unknown> = {}): DailyActivityListItem => ({
  ...dailyActivityListRowSchema.parse(dbRow(overrides)),
  views: { Comments: view },
});
const typedOnly = { Requester: "Front desk", RequesterPersonId: null, RequesterPersonName: null };

const requesterColumn = buildColumns({
  choices: [],
  clearable: true,
  initial: "",
}).find((column) => column.key === "Requester")!;

/** What the repository hands usp_DailyActivity_Update for the payload a cell edit sent. */
async function procPeople(payload: FormValues) {
  execProc.mockResolvedValueOnce([dbRow()]);
  await updateDailyActivity(updateDailyActivityFormSchema.parse(payload), 1);
  const params = execProc.mock.calls.at(-1)![1] as Record<string, unknown>;
  return {
    Requester: params.Requester,
    RequesterPersonId: params.RequesterPersonId,
    AssignedTo: params.AssignedTo,
    AssignedToPersonId: params.AssignedToPersonId,
  };
}

const sent = () => update.mock.calls.at(-1)![0] as FormValues;
const assignedKept = { AssignedTo: null, AssignedToPersonId: 8 };

beforeEach(() => {
  execProc.mockReset();
  update.mockReset();
  update.mockImplementation(() =>
    Promise.resolve({ ok: true, data: dailyActivityRowSchema.parse(dbRow()) }),
  );
});

describe("daily activity requester: the linked person's name", () => {
  it("the row schemas keep both names the procs return", () => {
    const row = dailyActivityRowSchema.parse(dbRow());
    expect(row.RequesterPersonName).toBe("Jane Doe");
    expect(row.AssignedToPersonName).toBe("Sam Lee");
    expect(listItem().RequesterPersonName).toBe("Jane Doe");
  });

  it("the Requester cell shows the linked person, and a typed name when there is no link", () => {
    expect(requesterColumn.render(listItem())).toBe("Jane Doe");
    expect(requesterColumn.edit!.value(listItem())).toBe("Jane Doe");
    expect(requesterColumn.render(listItem(typedOnly))).toBe("Front desk");
  });

  it("the card names the requester as plain text", () => {
    const card = (row: DailyActivityListItem) =>
      renderToStaticMarkup(createElement(RequesterLine, { row }));
    expect(card(listItem())).toContain("Jane Doe");
    expect(card(listItem(typedOnly))).toContain("Front desk");
    expect(card(listItem({ ...typedOnly, Requester: null }))).toBe("");
    expect(card(listItem({ RequesterPersonName: "<b>Jane</b>" }))).toContain(
      "&lt;b&gt;Jane&lt;/b&gt;",
    );
  });
});

describe("daily activity requester: list cell edits keep the link unless it is changed", () => {
  it("editing another cell keeps both person links", async () => {
    await saveDailyActivityCell(listItem(), "task", "Check the second invoice");
    expect(await procPeople(sent())).toEqual({
      Requester: null,
      RequesterPersonId: 7,
      ...assignedKept,
    });
  });

  it("leaving the Requester cell with the shown name sends the link, not the name", async () => {
    await saveDailyActivityCell(listItem(), "requester", "Jane Doe");
    expect(await procPeople(sent())).toEqual({
      Requester: null,
      RequesterPersonId: 7,
      ...assignedKept,
    });
  });

  it("typing a different name replaces the requester link only", async () => {
    await saveDailyActivityCell(listItem(), "requester", "Front desk");
    expect(await procPeople(sent())).toEqual({
      Requester: "Front desk",
      RequesterPersonId: null,
      ...assignedKept,
    });
  });

  it("clearing the cell clears both requester fields only", async () => {
    await saveDailyActivityCell(listItem(), "requester", "");
    expect(await procPeople(sent())).toEqual({
      Requester: null,
      RequesterPersonId: null,
      ...assignedKept,
    });
  });
});
