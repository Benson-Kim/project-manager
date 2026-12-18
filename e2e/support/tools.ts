import type { Locator, Page } from "@playwright/test";

/**
 * A view tool by its test id. Every list keeps the less-used ones (Table layout, Full screen,
 * Print, the exports) behind ⋮: `list-more` on a list, `todo-more` on the to-do views. Opens ⋮
 * first where there is one and the tool is behind it.
 */
export async function tool(page: Page, testId: string): Promise<Locator> {
  const target = page.getByTestId(testId);
  const more = page.getByTestId("todo-more").or(page.getByTestId("list-more")).first();
  if ((await more.count()) > 0 && !(await target.first().isVisible())) {
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  }
  return target;
}

/**
 * One of a row's actions by its test id (ADR-0097): the button in the row, or the item in the
 * row's ⋮ when the row is too narrow for it. Opens ⋮ first when that is where it is.
 */
export async function action(page: Page, testId: string): Promise<Locator> {
  const target = page.getByTestId(testId);
  await target.waitFor({ state: "attached" });
  const row = page.locator('[data-row-actions="fitted"]').filter({ has: target });
  await row.waitFor({ state: "attached" });
  if (!(await target.isVisible())) await row.locator('button[aria-haspopup="menu"]').click();
  return target;
}
