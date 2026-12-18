import { describe, expect, it } from "vitest";
import { navRows, nextPlace, placeFrom, placeId } from "../components/permission-grid-nav";

const rows = navRows([
  { key: "execution", modules: ["boards", "checklists"] },
  { key: "workspace", modules: ["notes"] },
]);
const go = (from: string, name: string, column: number, ctrl = false) =>
  nextPlace(rows, from, { name, ctrl }, column);

describe("places in the permissions grid", () => {
  it.each(["column:read", "group:execution", "section:parking-lot", "cell:todo-items:delete"])(
    "%s is read back as it was written",
    (id) => expect(placeId(placeFrom(id)!)).toBe(id),
  );

  it.each(["", null, undefined, "column:fly", "section:projects", "cell:notes", "cell:x:read"])(
    "%s is no place",
    (id) => expect(placeFrom(id)).toBeNull(),
  );
});

describe("keys in the permissions grid", () => {
  it("left and right go from the name to Delete and stop at either end", () => {
    expect(go("section:boards", "ArrowRight", 0)).toEqual({ id: "cell:boards:read", column: 1 });
    expect(go("cell:boards:read", "ArrowLeft", 1)).toEqual({ id: "section:boards", column: 0 });
    expect(go("section:boards", "ArrowLeft", 0)?.id).toBe("section:boards");
    expect(go("cell:boards:delete", "ArrowRight", 4)?.id).toBe("cell:boards:delete");
  });

  it("up and down keep the column past a group's name", () => {
    expect(go("cell:checklists:update", "ArrowDown", 3)).toEqual({
      id: "group:workspace",
      column: 3,
    });
    expect(go("group:workspace", "ArrowDown", 3)?.id).toBe("cell:notes:update");
    expect(go("cell:notes:update", "ArrowDown", 3)?.id).toBe("cell:notes:update");
  });

  it("the headings are above the first group", () => {
    expect(go("group:execution", "ArrowUp", 2)?.id).toBe("column:create");
    expect(go("group:execution", "ArrowUp", 0)?.id).toBe("column:read");
  });

  it("Home and End go along the row, and with Ctrl to the first and last row", () => {
    expect(go("cell:boards:update", "Home", 3)?.id).toBe("section:boards");
    expect(go("section:boards", "End", 0)?.id).toBe("cell:boards:delete");
    expect(go("cell:boards:update", "Home", 3, true)?.id).toBe("column:update");
    expect(go("cell:boards:update", "End", 3, true)?.id).toBe("cell:notes:update");
  });

  it("other keys, and a place no longer in view, do not move", () => {
    expect(go("cell:boards:read", "a", 1)).toBeNull();
    expect(go("cell:financials:read", "ArrowDown", 1)).toBeNull();
  });
});
