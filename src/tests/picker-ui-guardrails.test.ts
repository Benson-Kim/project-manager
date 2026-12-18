import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: both option pickers float a listbox over the page, and their
 * options commit on mousedown. A panel that stays open after a choice therefore swallows the next
 * click, which is how the first Playwright run of the requirement sheet lost its Save button. The
 * rule for both: choosing closes the panel, and a click on the input reopens it.
 */
const MULTI = "src/components/ui/form/multi-select.tsx";
const COMBO = "src/components/ui/form/combobox.tsx";
const MENU = "src/components/ui/menu.tsx";

function source(path: string): string {
  return readFileSync(path, "utf8");
}

/** The text of a `const <name> = useCallback(…)` declaration, up to its closing line. */
function callback(path: string, name: string): string {
  const text = source(path);
  const start = text.indexOf(`const ${name} = useCallback(`);
  expect(start, `${path}: const ${name} = useCallback(`).toBeGreaterThan(-1);
  const length = text.slice(start).search(/\n {2}[)}][^\n]*;/);
  expect(length, `${path}: end of ${name}`).toBeGreaterThan(0);
  return text.slice(start, start + length);
}

describe("an option picker closes its panel when it commits a choice", () => {
  it.each([
    [MULTI, "clear"],
    [COMBO, "select"],
  ])("%s closes the panel in %s()", (path, name) => {
    expect(callback(path, name)).toContain("setOpen(false)");
  });

  it("the multi-select's pick() closes the panel through clear()", () => {
    expect(callback(MULTI, "pick")).toContain("clear();");
  });

  it.each([MULTI, COMBO])("%s reopens on a click, not only on focus", (path) => {
    // After a pick the input still has focus, so onFocus cannot bring the panel back.
    expect(source(path)).toContain("onClick={() => setOpen(true)}");
    expect(source(path)).toContain("onFocus={() => setOpen(true)}");
  });

  it("the multi-select takes the panel out of the tree when it is closed or has nothing to list", () => {
    expect(source(MULTI)).toContain("const listed = open && itemCount > 0;");
    expect(source(MULTI)).toContain("hidden={!listed}");
  });

  it("the combobox takes the panel out of the tree when it is closed or has nothing to list", () => {
    expect(source(COMBO)).toContain("const listed = open && itemCount > 0;");
    expect(source(COMBO)).toContain("hidden={!listed}");
  });

  it("places the multi-select's panel against the whole field, so opening up never covers a chip", () => {
    expect(source(MULTI)).toContain("usePopoverPlacement(fieldRef, listRef");
    expect(source(MULTI)).toContain('<div ref={fieldRef} className="relative">');
  });

  it("draws the multi-select's chips inside the box, before the text", () => {
    const multi = source(MULTI);
    expect(multi.indexOf("<ChipTag")).toBeGreaterThan(
      multi.indexOf("flex min-h-control flex-wrap"),
    );
    expect(multi.search(/<input\s+ref=\{inputRef\}/)).toBeGreaterThan(multi.indexOf("<ChipTag"));
    expect(multi).toContain('e.key === "Backspace" && query === ""');
  });

  it.each([MULTI, COMBO, MENU])(
    "%s lets the shared placement put its panel in the window, so no scrolling box squeezes it",
    (path) => {
      // A panel placed inside its box (absolute, bottom-full) is cut by any form or sheet that
      // scrolls, and flips up into a two-row strip in a short dialog.
      const text = source(path);
      expect(text).toContain("usePopoverPlacement(");
      expect(text).toMatch(/className="fixed z-\(--z-dropdown\)/);
      expect(text).not.toContain("bottom-full");
      expect(text).not.toContain("absolute z-(--z-dropdown)");
    },
  );

  it("caps the menu to the room in the window and scrolls it, so its last items stay reachable", () => {
    // Ten matrices in the responsibility menu pushed New, Rename and Delete under the window's
    // bottom edge, where a clipped panel left no way to reach them.
    const menu = source(MENU);
    expect(menu).toMatch(/usePopoverPlacement\([^)]*fit: true/);
    expect(menu).toContain("overflow-y-auto");
    expect(menu).not.toMatch(/role="menu"[\s\S]*?overflow-hidden/);
  });

  it.each([MULTI, COMBO])("%s floats the panel on the dropdown layer", (path) => {
    // --z-dropdown (55) sits above --z-sheet and --z-dialog, so the panel is not ordered against
    // the overlay it opens inside.
    expect(source(path)).toContain("z-(--z-dropdown)");
    expect(source(path)).not.toContain("z-(--z-dialog)");
  });
});

describe("the combobox's Add new item comes first and is never taken by accident", () => {
  const combo = source(COMBO);

  it("draws Add new before the listed options", () => {
    const addNew = combo.indexOf('data-testid="combobox-add-new"');
    expect(addNew).toBeGreaterThan(-1);
    expect(combo.indexOf("{ranked.map(", addNew)).toBeGreaterThan(addNew);
    expect(combo.lastIndexOf("{ranked.map(", addNew)).toBe(-1);
  });

  it("lets the arrow keys reach Add new at the top and nowhere above it", () => {
    expect(combo).toContain("const firstIndex = addNew ? ADD_NEW : 0;");
    expect(combo).toContain("setActiveIndex((i) => Math.max(i - 1, firstIndex));");
  });

  it("takes Add new on Enter only after the arrow keys moved to it, so typing then Enter never creates", () => {
    expect(combo).toContain("if (open && onAddNew && keyedRef.current) {");
    expect(combo).toContain(
      "if (open && active && (keyedRef.current || active.rank < NO_MATCH)) {",
    );
  });

  it("starts the typed text over in a box that adds each pick, once Add new takes it", () => {
    expect(callback(COMBO, "chooseAddNew")).toContain('if (onPick) setQuery("");');
  });

  it("rounds Add new with the list, which has no padding of its own", () => {
    const item = combo.slice(combo.indexOf('data-testid="combobox-add-new"'));
    expect(item.slice(0, item.indexOf("onMouseDown"))).toContain(
      "first:rounded-t-md last:rounded-b-md",
    );
    const list = /role="listbox"[\s\S]*?className="([^"]*)"/.exec(combo)?.[1] ?? "";
    expect(list).toContain("rounded-md");
    expect(list).not.toMatch(/(^|\s)p[xy]?-\d/);
  });
});
