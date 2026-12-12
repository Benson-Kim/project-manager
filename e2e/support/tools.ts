import type { Locator, Page } from "@playwright/test";

/**
 * A view tool by its test id. The to-do views keep the less-used ones (Print, Arrange columns,
 * Columns, Days off, the exports, Table / Cards) behind ⋯ (TodoViewBar); other pages show them
 * as buttons. Opens ⋯ first where there is one and the tool is behind it.
 */
export async function tool(page: Page, testId: string): Promise<Locator> {
  const target = page.getByTestId(testId);
  const more = page.getByTestId("todo-more");
  if ((await more.count()) > 0 && !(await target.first().isVisible())) {
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  }
  return target;
}
