import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { execProc } from "@/tests/db-mock";

vi.mock("@/lib/db", () => import("@/tests/db-mock"));

import { MyWorkPanel } from "../components/my-work-panel";

it("shows work outside any project beside project work, each with its own link", async () => {
  const row = {
    AssignmentId: 1,
    ProjectId: 2,
    ProjectName: "Clinic",
    EntityName: "app.TodoItem",
    EntityId: 30,
    WorkTitle: "Order the beds",
    DueDate: null,
    Status: "Open",
    EffortHours: null,
  };
  execProc.mockResolvedValue([
    row,
    { ...row, AssignmentId: 2, EntityId: 31, ProjectId: null, ProjectName: null },
  ]);
  const html = renderToStaticMarkup(await MyWorkPanel({ userId: 7, today: "2026-12-16" }));
  expect(html.match(/data-testid="my-work-row"/g)).toHaveLength(2);
  expect(html).toContain('href="/projects/2/todos?id=30"');
  expect(html).toContain('href="/todo?id=31"');
  expect(html).not.toContain("null");
});
