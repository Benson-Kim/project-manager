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
