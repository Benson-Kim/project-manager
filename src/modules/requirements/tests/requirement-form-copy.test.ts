import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createRequirementFormSchema,
  updateRequirementFormSchema,
} from "../schemas/requirement-form";

const editedChild = {
  projectId: "7",
  parentRequirementId: "12",
  requirementId: "40",
  rowVer: "3",
  requirementType: "FR",
  requirement: "Kept text",
};

describe("saving an edited sub-requirement as a new copy", () => {
  it("keeps the copy under the same parent", () => {
    const parsed = createRequirementFormSchema.safeParse(editedChild);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.parentRequirementId).toBe(12);
  });

  it("lets the ordinary save ignore the parent", () => {
    const parsed = updateRequirementFormSchema.safeParse(editedChild);
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty("parentRequirementId");
  });

  it("sends the saved parent from the edit form, not only from a new child", () => {
    const source = readFileSync(join(__dirname, "../components/requirement-form.tsx"), "utf8");
    expect(source).toMatch(
      /initialParent\?\.RequirementId \?\? requirement\?\.ParentRequirementId \?\? null/,
    );
    expect(source).toContain('name="parentRequirementId" value={parentId}');
  });
});
