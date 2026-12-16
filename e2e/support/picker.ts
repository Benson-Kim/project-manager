import type { Locator } from "@playwright/test";

/** What a picker's open list offers, leaving out its "Add new" item, which comes first. */
export function listedOptions(scope: Locator): Locator {
  return scope
    .getByRole("listbox")
    .locator('[role="option"]:not([data-testid="combobox-add-new"])');
}
