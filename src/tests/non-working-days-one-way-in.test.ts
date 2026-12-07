import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Marking vacation, days off and statutory holidays has one way in.
 *
 * The month calendar had the button, the dialog and the permission to set a holiday wired into
 * itself, so offering the same thing on the planner meant copying all three — and the copies
 * would drift the first time the dialog gained a field. `NonWorkingDaysButton` now holds them,
 * and reads the month's marks itself when the view has none, so a view offers this in one line.
 *
 * This keeps it that way: the dialog is reached through the button and nowhere else.
 */

const COMPONENTS = join("src", "modules", "todo-items", "components");
const BUTTON = "non-working-days-button.tsx";

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });

const OPENS_DIALOG = /from\s+"[^"]*non-working-days-dialog"/;
const OPENS_BUTTON = /from\s+"[^"]*non-working-days-button"/;

describe("the way in to marking days not worked", () => {
  it("is the one button: nothing else opens the dialog", () => {
    const opens = sourceFiles("src")
      .filter((path) => OPENS_DIALOG.test(readFileSync(path, "utf8")))
      .map((path) => path.split(/[\\/]/).at(-1));
    expect(opens).toEqual([BUTTON]);
  });

  it("is offered on both views that show days", () => {
    for (const view of ["todo-calendar.tsx", "todo-planner.tsx"])
      expect(OPENS_BUTTON.test(readFileSync(join(COMPONENTS, view), "utf8"))).toBe(true);
  });
});
