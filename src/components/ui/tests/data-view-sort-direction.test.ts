import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveSort } from "@/lib/list-params";
import { DAILY_ACTIVITY_SORT } from "@/modules/daily-activities/schemas/daily-activity";
import { ariaSort, headerSort } from "../data-view/sorting";

describe("the direction a header shows before anybody sorts", () => {
  it("is the one the server used, so newest first is announced as descending", () => {
    const column = {
      key: "RequestDate",
      header: "Request date",
      priority: 1 as const,
      render: () => null,
    };
    const current = resolveSort(DAILY_ACTIVITY_SORT, { sort: null, dir: null });
    const state = headerSort(column, DAILY_ACTIVITY_SORT, current);
    expect(ariaSort(state)).toBe("descending");
    expect(state?.next).toBe("asc");
  });

  it("is resolved in the list by that same rule", () => {
    const view = readFileSync("src/components/ui/data-view/data-view.tsx", "utf8");
    expect(view).toContain("const currentSort = resolveSort(sort, {");
  });
});
