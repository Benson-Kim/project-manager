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
  createQuestionAnswerAction: vi.fn(),
  updateQuestionAnswerAction: (input: FormValues) => update(input) as Promise<unknown>,
}));

import {
  questionAnswerColumns,
  saveQuestionAnswerCell,
  type QuestionAnswerListItem,
} from "../components/questions-answers-view";
import { updateQuestionAnswer } from "../repository/question-answers";
import { questionAnswerListRowSchema, questionAnswerRowSchema } from "../schemas/question-answer";
import { updateQuestionAnswerFormSchema } from "../schemas/question-answer-form";

/** A row as usp_QuestionAnswer_List returns it: assigned to Jane Doe, no typed name. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    QuestionAnswerId: 41,
    ProjectId: 2,
    Question: "Who signs off the design?",
    Answer: null,
    Category: null,
    Priority: null,
    AssignedTo: null,
    AssignedToPersonId: 7,
    AssignedToPersonName: "Jane Doe",
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "6",
    TotalCount: 1,
    ActorAccess: "Manager",
    ...overrides,
  };
}

const view = { html: null, node: null };
const listItem = (overrides: Record<string, unknown> = {}): QuestionAnswerListItem => ({
  ...questionAnswerListRowSchema.parse(dbRow(overrides)),
  views: { Answer: view },
});
const typedOnly = {
  AssignedTo: "Steering group",
  AssignedToPersonId: null,
  AssignedToPersonName: null,
};

const assignedColumn = questionAnswerColumns.find((column) => column.key === "AssignedTo")!;

/** What the repository hands usp_QuestionAnswer_Update for the payload a cell edit sent. */
async function procPair(payload: FormValues) {
  execProc.mockResolvedValueOnce([dbRow()]);
  await updateQuestionAnswer(updateQuestionAnswerFormSchema.parse(payload), 1);
  const params = execProc.mock.calls.at(-1)![1] as Record<string, unknown>;
  return { AssignedTo: params.AssignedTo, AssignedToPersonId: params.AssignedToPersonId };
}

const sent = () => update.mock.calls.at(-1)![0] as FormValues;

beforeEach(() => {
  execProc.mockReset();
  update.mockReset();
  update.mockImplementation(() =>
    Promise.resolve({ ok: true, data: questionAnswerRowSchema.parse(dbRow()) }),
  );
});

describe("question assigned to: the linked person's name", () => {
  it("the row schemas keep the name the procs return", () => {
    expect(questionAnswerRowSchema.parse(dbRow()).AssignedToPersonName).toBe("Jane Doe");
    expect(listItem().AssignedToPersonName).toBe("Jane Doe");
  });

  it("the cell shows the linked person, and a typed name when there is no link", () => {
    expect(assignedColumn.render(listItem())).toBe("Jane Doe");
    expect(assignedColumn.edit!.value(listItem())).toBe("Jane Doe");
    expect(assignedColumn.render(listItem(typedOnly))).toBe("Steering group");
  });
});

describe("question assigned to: list cell edits keep the link unless it is changed", () => {
  it("editing another cell keeps the person link", async () => {
    await saveQuestionAnswerCell(listItem(), "question", "Who approves the design?");
    expect(await procPair(sent())).toEqual({ AssignedTo: null, AssignedToPersonId: 7 });
  });

  it("leaving the cell with the shown name sends the link, not the name", async () => {
    await saveQuestionAnswerCell(listItem(), "assignedTo", "Jane Doe");
    expect(await procPair(sent())).toEqual({ AssignedTo: null, AssignedToPersonId: 7 });
  });

  it("typing a different name replaces the link", async () => {
    await saveQuestionAnswerCell(listItem(), "assignedTo", "Steering group");
    expect(await procPair(sent())).toEqual({
      AssignedTo: "Steering group",
      AssignedToPersonId: null,
    });
  });

  it("clearing the cell clears both", async () => {
    await saveQuestionAnswerCell(listItem(), "assignedTo", "");
    expect(await procPair(sent())).toEqual({ AssignedTo: null, AssignedToPersonId: null });
  });
});
