import { describe, expect, it } from "vitest";
import {
  SHARED_SPACE_ENTITIES,
  createColumnInputFor,
  labelInputsFor,
  type CustomColumnEntity,
} from "@/lib/custom-columns/register";

/**
 * A list's own column names and added columns belong to a space. Daily activities and to-dos may
 * belong to no project, so their columns have the shared space too (migration 110); every other
 * list's records always have one, and asking for the shared space there is refused here rather than
 * at the table's NOT NULL, which would answer with a server error instead of a reason.
 */

const BUILT_INS = [{ key: "Task", name: "Task" }] as const;

const label = (entity: CustomColumnEntity) => labelInputsFor(BUILT_INS, entity);
const column = (entity: CustomColumnEntity, projectId: number | null) =>
  createColumnInputFor(entity).safeParse({ projectId, name: "Owner", kind: "text" }).success;

describe("which lists have a shared space", () => {
  it("is the two lists whose records may have no project", () => {
    expect([...SHARED_SPACE_ENTITIES].sort()).toEqual(["DailyActivity", "TodoItem"]);
  });

  it.each(SHARED_SPACE_ENTITIES)("%s renames and adds columns with no project", (entity) => {
    const inputs = label(entity);
    expect(
      inputs.set.safeParse({ projectId: null, columnKey: "Task", label: "Job", rowVer: null })
        .success,
    ).toBe(true);
    expect(inputs.clear.safeParse({ projectId: null, columnKey: "Task", rowVer: 1 }).success).toBe(
      true,
    );
    expect(column(entity, null)).toBe(true);
  });

  it.each(["Requirement", "Keyword", "Supplier"] as const)(
    "%s has no shared space, so a column there needs a project",
    (entity) => {
      const inputs = label(entity);
      expect(
        inputs.set.safeParse({ projectId: null, columnKey: "Task", label: "Job", rowVer: null })
          .success,
      ).toBe(false);
      expect(
        inputs.clear.safeParse({ projectId: null, columnKey: "Task", rowVer: 1 }).success,
      ).toBe(false);
      expect(column(entity, null)).toBe(false);
      expect(column(entity, 4)).toBe(true);
    },
  );

  it("still refuses an id that is not a project", () => {
    for (const projectId of [0, -3, 2.5]) {
      expect(
        label("DailyActivity").set.safeParse({
          projectId,
          columnKey: "Task",
          label: "Job",
          rowVer: null,
        }).success,
      ).toBe(false);
    }
  });
});
