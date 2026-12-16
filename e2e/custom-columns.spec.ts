import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { escapeRegExp } from "./support/datasheet";
import { waitForRichTextEditors } from "./support/editor";
import { tool } from "./support/tools";

/**
 * Columns a project adds to its daily activities, to-do list, suppliers and keywords: added
 * through the shared columns dialog, filled in the datasheet, and still filled after a reload.
 * Runs as e2e-pm on a project of its own, so earlier runs never fill up the column limit.
 */

const D = messages.datasheet;
const COLUMN = "Vendor ref";
const cell = (column: string, row: string) =>
  new RegExp(`^${escapeRegExp(D.cellLabel(column, row))}$`);
// Matched on the header's own text, so a built-in header that contains the name never matches.
const header = (page: Page, name: string) =>
  page.getByRole("columnheader").filter({ has: page.getByText(name, { exact: true }) });

async function createProject(page: Page): Promise<string> {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(`E2E columns project ${Date.now()}`);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function expectCreated(page: Page, form: string) {
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId(form)).toHaveCount(0);
}

async function addTextColumn(page: Page, title: string) {
  await (await tool(page, "register-columns")).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog.getByTestId("register-column")).toHaveCount(0);
  await dialog.getByTestId("register-column-add-name").fill(COLUMN);
  await dialog.getByTestId("register-column-add-kind").selectOption("text");
  await dialog.getByTestId("register-column-add-save").click();
  await expect(dialog.getByTestId("register-column")).toHaveCount(1, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(header(page, COLUMN)).toBeVisible({ timeout: 30_000 });
}

async function fillAndReload(page: Page, row: string, value: string) {
  const field = page.getByRole("textbox", { name: cell(COLUMN, row) });
  await field.fill(value);
  await field.press("Enter");
  await expect(page.getByTestId("live-announcer")).toHaveText(D.saved(COLUMN), {
    timeout: 30_000,
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: cell(COLUMN, row) })).toHaveValue(value, {
    timeout: 30_000,
  });
}

// Added columns belong to a project, so the main-menu page shows them only when its project filter
// picks that one project. The list of every project still renames its built-in columns.
async function expectOnMainMenu(
  page: Page,
  path: string,
  { projectId, row, value }: { projectId: string; row: string; value: string },
) {
  await page.goto(`${path}?project=${projectId}&view=list`);
  await expect(page.getByRole("textbox", { name: cell(COLUMN, row) })).toHaveValue(value, {
    timeout: 30_000,
  });
  await expect(await tool(page, "register-columns")).toBeVisible();

  await page.goto(`${path}?view=list`);
  await expect(page.getByTestId("data-view-table")).toBeVisible({ timeout: 30_000 });
  await expect(header(page, COLUMN)).toHaveCount(0);
  await (await tool(page, "register-columns")).click();
  await expect(page.getByTestId("register-columns-dialog")).toBeVisible();
  await expect(page.getByTestId("register-column-add")).toHaveCount(0);
  await page.keyboard.press("Escape");
}

/** Renames a built-in column in the open list, closes the dialog and answers the question. */
async function renameColumn(
  page: Page,
  {
    title,
    key,
    name,
    everywhere,
  }: { title: string; key: string; name: string; everywhere: boolean },
) {
  await (await tool(page, "register-columns")).click();
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByTestId(`register-label-${key}-name`).fill(name);
  await dialog.getByTestId(`register-label-${key}-save`).click();
  await expect(dialog.getByTestId(`register-label-${key}-reset`)).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  const E = messages.customColumns.everywhere;
  const question = page.getByRole("dialog", { name: E.title });
  await question.getByRole("button", { name: everywhere ? E.yes : E.no, exact: true }).click();
  await expect(question).toBeHidden({ timeout: 30_000 });
}

test.describe("project custom columns", () => {
  test("a column added to daily activities keeps its value across a reload", async ({ page }) => {
    const projectId = await createProject(page);
    const task = `E2E activity ${Date.now()}`;
    await page.goto(`/projects/${projectId}/daily-activities?id=new`);
    const form = page.getByTestId("daily-activity-form");
    await expect(form).toBeVisible();
    await form.getByLabel(messages.dailyActivities.task, { exact: true }).fill(task);
    await form.getByLabel(messages.dailyActivities.requester).fill("E2E Tester");
    await form.getByLabel(messages.dailyActivities.taskType).selectOption("Technical");
    await page.getByTestId("daily-activity-save").click();
    await expectCreated(page, "daily-activity-form");

    await page.goto(`/projects/${projectId}/daily-activities?view=list`);
    await addTextColumn(page, messages.customColumns.activityTitle);
    await fillAndReload(page, task, "PO-1042");
    await expectOnMainMenu(page, "/daily-activities", { projectId, row: task, value: "PO-1042" });
  });

  test("a column added to the to-do list keeps its value across a reload", async ({ page }) => {
    const projectId = await createProject(page);
    const title = `E2E todo ${Date.now()}`;
    await page.goto(`/projects/${projectId}/todos?id=new`);
    const form = page.getByTestId("todo-item-form");
    await expect(form).toBeVisible();
    await waitForRichTextEditors(form);
    await form.getByLabel(messages.todoItems.todoItem).fill(title);
    await form.getByLabel(messages.todoItems.priority).selectOption("High");
    await form.getByLabel(messages.todoItems.status).selectOption("Not Started");
    await page.getByTestId("todo-item-save").click();
    await expectCreated(page, "todo-item-form");

    await page.goto(`/projects/${projectId}/todos?view=list`);
    await addTextColumn(page, messages.customColumns.todoTitle);
    await fillAndReload(page, title, "PO-2077");
    await expectOnMainMenu(page, "/todo", { projectId, row: title, value: "PO-2077" });
  });

  test("a column added to suppliers keeps its value across a reload", async ({ page }) => {
    const projectId = await createProject(page);
    const name = `E2E supplier ${Date.now()}`;
    await page.goto(`/projects/${projectId}/suppliers?id=new`);
    const form = page.getByTestId("supplier-form");
    await expect(form).toBeVisible();
    await form.getByLabel(messages.suppliers.supplierName).fill(name);
    await form.getByLabel(messages.suppliers.contractEndDate).fill("2027-03-31");
    await form.getByLabel(messages.suppliers.rating).selectOption("Good");
    await page.getByTestId("supplier-save").click();
    await expectCreated(page, "supplier-form");

    await page.goto(`/projects/${projectId}/suppliers?view=list`);
    await addTextColumn(page, messages.customColumns.supplierTitle);
    await fillAndReload(page, name, "PO-3105");
  });

  test("a column added to keywords keeps its value across a reload", async ({ page }) => {
    const projectId = await createProject(page);
    const keyword = `E2E keyword ${Date.now()}`;
    await page.goto(`/projects/${projectId}/keywords?id=new`);
    const form = page.getByTestId("keyword-form");
    await expect(form).toBeVisible();
    await form.getByLabel(messages.keywords.keyword, { exact: true }).fill(keyword);
    await form.getByLabel(messages.keywords.definition).fill("Term used in the e2e run");
    await page.getByTestId("keyword-save").click();
    await expectCreated(page, "keyword-form");

    await page.goto(`/projects/${projectId}/keywords?view=list`);
    await addTextColumn(page, messages.customColumns.keywordTitle);
    await fillAndReload(page, keyword, "PO-4210");
  });
});

/**
 * Names reused everywhere follow the person into every list, so this signs in as someone no other
 * spec reads these lists as: e2e-pm's headings are asserted by specs running at the same time.
 */
test.describe("column names reused everywhere", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a column renamed outside a project can be reused everywhere", async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto("/login");
    await page.getByLabel(messages.auth.username).fill("e2e-contributor");
    await page
      .getByLabel(messages.auth.password, { exact: true })
      .fill(process.env.E2E_USER_PASSWORD!);
    await page.getByRole("button", { name: messages.auth.signIn }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    const projects = [await createProject(page), await createProject(page)];

    for (const list of [
      {
        main: "/daily-activities",
        inProject: "daily-activities",
        title: messages.customColumns.activityTitle,
        key: "Requester",
      },
      {
        main: "/todo",
        inProject: "todos",
        title: messages.customColumns.todoTitle,
        key: "Priority",
      },
    ]) {
      const here = `Here ${Date.now()}`;
      const everywhere = `Everywhere ${Date.now()}`;
      const urls = projects.map((id) => `/projects/${id}/${list.inProject}?view=list`);

      await page.goto(`${list.main}?view=list`);
      await renameColumn(page, { ...list, name: here, everywhere: false });
      await expect(header(page, here)).toBeVisible({ timeout: 30_000 });
      await page.goto(urls[0]!);
      await expect(page.getByTestId("data-view-table")).toBeVisible({ timeout: 30_000 });
      await expect(header(page, here)).toHaveCount(0);

      await page.goto(`${list.main}?view=list`);
      await renameColumn(page, { ...list, name: everywhere, everywhere: true });
      for (const url of [...urls, `${list.main}?view=list&project=none`]) {
        await page.goto(url);
        await expect(header(page, everywhere)).toBeVisible({ timeout: 30_000 });
      }

      // Back to the default names, for the next run.
      await page.goto(`${list.main}?view=list`);
      await (await tool(page, "register-columns")).click();
      const reset = page.getByTestId(`register-label-${list.key}-reset`);
      await reset.click();
      await expect(reset).toHaveCount(0, { timeout: 30_000 });
      await page.keyboard.press("Escape");
      const question = page.getByRole("dialog", { name: messages.customColumns.everywhere.title });
      await question.getByTestId("register-names-question-yes").click();
      await expect(question).toBeHidden({ timeout: 30_000 });
    }
  });
});
