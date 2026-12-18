import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { localDay } from "./support/calendar";
import { waitForHydrated } from "./support/datasheet";

const M = messages.checklists;
const C = messages.customColumns;
const D = messages.datasheet;

const startDay = localDay(12);
const dueDay = localDay(21);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cell = (column: string, row: string) =>
  new RegExp(`^${escapeRegExp(D.cellLabel(column, row))}$`);
// Matched on the header's own text: a part match such as "Due" would also find
// the built-in "Due date" column whenever the sheet is wide enough to show it.
const header = (page: Page, name: string) =>
  page.getByRole("columnheader").filter({ has: page.getByText(name, { exact: true }) });

async function createProject(page: Page): Promise<string> {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(`E2E checklist project ${Date.now()}`);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function createChecklist(page: Page, projectId: string, name: string) {
  await page.goto(`/projects/${projectId}/checklists`);
  await expect(page.getByText(M.none)).toBeVisible();
  const field = page.getByTestId("checklist-name");
  await waitForHydrated(field);
  await field.fill(name);
  await page.getByTestId("checklist-save").click();
  await expect(page).toHaveURL(/\/checklists\?checklist=\d+$/, { timeout: 30_000 });
  await page.goto(`${page.url()}&view=list`);
  await expect(page.getByTestId("datasheet-add-row")).toBeVisible();
}

async function addColumn(page: Page, name: string, kind: string, action?: string) {
  await page.getByTestId("add-column").click();
  const dialog = page.getByRole("dialog", { name: C.addColumnTitle });
  await dialog.getByTestId("add-column-name").fill(name);
  await dialog.getByTestId("add-column-kind").selectOption(kind);
  if (action) await dialog.getByTestId("add-column-action").selectOption(action);
  await dialog.getByTestId("add-column-save").click();
  await expect(dialog).toBeHidden();
  await expect(header(page, name)).toBeVisible();
}

async function addItem(page: Page, title: string) {
  const field = page
    .getByTestId("datasheet-add-row")
    .getByRole("textbox", { name: D.newEntryField(M.item) });
  await field.fill(title);
  await field.press("Enter");
  await expect(page.getByRole("textbox", { name: cell(M.item, title) })).toHaveValue(title, {
    timeout: 30_000,
  });
}

async function createStakeholder(page: Page, projectId: string, firstName: string) {
  await page.goto(`/projects/${projectId}/stakeholders?id=new`);
  const form = page.getByTestId("stakeholder-form");
  await expect(form).toBeVisible();
  await form.getByLabel(messages.stakeholders.firstName).fill(firstName);
  await page.getByTestId("stakeholder-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(form).toHaveCount(0);
}

test.describe("checklists (ADR-0066)", () => {
  test("columns of every kind are added, filled, renamed and kept across a reload", async ({
    page,
  }) => {
    const projectId = await createProject(page);
    await createChecklist(page, projectId, `Go-live ${Date.now()}`);

    await addColumn(page, "Due", "date");
    await addColumn(page, "Note", "text");
    await addColumn(page, "Spec", "document");
    await addColumn(page, "Approval", "action", "signoff");
    await addColumn(page, "Follow up", "action", "todo");

    const title = `Sign the contract ${Date.now()}`;
    await addItem(page, title);

    const due = page.getByLabel(cell("Due", title));
    await due.fill(startDay);
    await due.press("Enter");
    const note = page.getByRole("textbox", { name: cell("Note", title) });
    await note.fill("Ask legal first");
    await note.press("Enter");
    await expect(page.getByTestId("live-announcer")).toHaveText(D.saved("Note"), {
      timeout: 30_000,
    });

    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("textbox", { name: cell(M.item, title) }) });

    // A link must be http or https; anything else is refused before it is saved.
    await row.getByTestId("custom-cell-link-edit").click();
    const linkDialog = page.getByRole("dialog", { name: "Spec" });
    await linkDialog.getByTestId("custom-cell-link-input").fill("javascript:alert(1)");
    await linkDialog.getByTestId("custom-cell-link-save").click();
    await expect(linkDialog.getByText(C.badLink)).toBeVisible();
    await linkDialog.getByTestId("custom-cell-link-input").fill("example.com/spec");
    await linkDialog.getByTestId("custom-cell-link-save").click();
    await expect(linkDialog).toBeHidden();
    const link = row.getByTestId("custom-cell-link");
    await expect(link).toHaveAttribute("href", "https://example.com/spec");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");

    await row.getByTestId("custom-cell-signoff").click();
    await expect(row.getByTestId("custom-cell-signed")).toBeVisible({ timeout: 30_000 });
    await row.getByTestId("custom-cell-todo").click();
    await expect(row.getByTestId("custom-cell-todo-link")).toBeVisible({ timeout: 30_000 });

    // The tick shows at once; who ticked it comes back with the saved row.
    await row.getByTestId("checklist-done").check();
    await expect(row.getByTestId("checklist-done")).toBeChecked();
    await expect(row.getByTestId("checklist-done")).toHaveAttribute("title", /^Done by /, {
      timeout: 30_000,
    });

    // Renaming a column changes its name only: every value stays under it.
    await page.getByTestId("manage-columns").click();
    const columns = page.getByTestId("columns-dialog");
    // Found by its saved name: the name box itself shows what is typed.
    const noteRow = columns.getByTestId("columns-dialog-row").filter({
      has: page.getByRole("button", { name: `${C.moveLeft}: Note`, exact: true }),
    });
    await noteRow.getByTestId("columns-dialog-name").fill("Comment");
    await columns.getByTestId("columns-dialog-save").click();
    // The box closes once every change is saved; until then it hides the sheet's headers.
    await expect(columns).toBeHidden({ timeout: 30_000 });
    await expect(header(page, "Comment")).toBeVisible({
      timeout: 30_000,
    });

    await page.reload();
    const reloaded = page.getByRole("row").filter({
      has: page.getByRole("textbox", { name: cell(M.item, title) }),
    });
    await expect(page.getByLabel(cell("Due", title))).toHaveValue(startDay);
    await expect(page.getByRole("textbox", { name: cell("Comment", title) })).toHaveValue(
      "Ask legal first",
    );
    await expect(reloaded.getByTestId("custom-cell-link")).toHaveAttribute(
      "href",
      "https://example.com/spec",
    );
    await expect(reloaded.getByTestId("custom-cell-signed")).toBeVisible();
    await expect(reloaded.getByTestId("custom-cell-todo-link")).toBeVisible();
    await expect(reloaded.getByTestId("checklist-done")).toBeChecked();

    // The to-do the button made is a real to-do of this project.
    await reloaded.getByTestId("custom-cell-todo-link").click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/todos\\?id=\\d+`));
  });

  test("start, due, priority and the assigned stakeholder are saved and kept across a reload", async ({
    page,
  }) => {
    const projectId = await createProject(page);
    const person = `Wanjiru ${Date.now()}`;
    await createStakeholder(page, projectId, person);
    await createChecklist(page, projectId, `Handover ${Date.now()}`);

    const title = `Book the venue ${Date.now()}`;
    await addItem(page, title);
    const announcer = page.getByTestId("live-announcer");
    const T = messages.todoItems;

    const start = page.getByLabel(cell(T.startDate, title));
    await start.fill(startDay);
    await start.press("Enter");
    await expect(announcer).toHaveText(D.saved(T.startDate), { timeout: 30_000 });
    const due = page.getByLabel(cell(T.dueDate, title));
    await due.fill(dueDay);
    await due.press("Enter");
    await expect(announcer).toHaveText(D.saved(T.dueDate), { timeout: 30_000 });
    await page.getByRole("combobox", { name: cell(T.priority, title) }).selectOption("High");
    await expect(announcer).toHaveText(D.saved(T.priority), { timeout: 30_000 });
    await page
      .getByRole("combobox", { name: cell(M.assignee, title) })
      .selectOption({ label: person });
    await expect(announcer).toHaveText(D.saved(M.assignee), { timeout: 30_000 });

    await page.reload();
    await expect(page.getByLabel(cell(T.startDate, title))).toHaveValue(startDay);
    await expect(page.getByLabel(cell(T.dueDate, title))).toHaveValue(dueDay);
    await expect(
      page.getByRole("combobox", { name: cell(T.priority, title) }).locator("option:checked"),
    ).toHaveText("High");
    await expect(
      page.getByRole("combobox", { name: cell(M.assignee, title) }).locator("option:checked"),
    ).toHaveText(person);
  });

  test("selected items go on the to-do calendar with their dates", async ({ page }) => {
    const projectId = await createProject(page);
    await createChecklist(page, projectId, `Launch ${Date.now()}`);
    const title = `Print the badges ${Date.now()}`;
    await addItem(page, title);
    const T = messages.todoItems;
    const due = page.getByLabel(cell(T.dueDate, title));
    await due.fill(dueDay);
    await due.press("Enter");
    await expect(page.getByTestId("live-announcer")).toHaveText(D.saved(T.dueDate), {
      timeout: 30_000,
    });

    await page.getByRole("checkbox", { name: messages.list.selectRow(title) }).check();
    await page.getByTestId("checklist-add-to-calendar").click();
    await expect(page.getByTestId("toast-success")).toHaveText(M.addedToCalendar, {
      timeout: 30_000,
    });

    await page.goto(`/projects/${projectId}/todos`);
    await expect(page.getByText(title).filter({ visible: true })).toBeVisible({ timeout: 30_000 });
  });

  test("an empty checklist on a phone keeps its toolbar, and the list takes the first item", async ({
    page,
  }) => {
    const projectId = await createProject(page);
    const name = `Phone ${Date.now()}`;
    await createChecklist(page, projectId, name);
    const url = page.url().replace(/&view=list$/, "");

    // A phone opens the grid first. With nothing in it yet, the page's tools stay in view.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);
    await expect(page.getByText(M.emptyBody)).toBeVisible();
    await expect(page.getByTestId("checklist-menu")).toBeVisible();
    await expect(page.getByTestId("checklist-search")).toBeVisible();

    const toList = page.getByTestId("view-list");
    await waitForHydrated(toList);
    await toList.click();
    await expect(page.getByTestId("datasheet-add-row")).toBeVisible();
    await addItem(page, "Pack the chairs");
  });

  test("search finds items by title and deleting a column asks first", async ({ page }) => {
    const projectId = await createProject(page);
    await createChecklist(page, projectId, `Search ${Date.now()}`);
    await addColumn(page, "Owner", "text");
    await addItem(page, "Book the venue");
    await addItem(page, "Order the badges");

    await page.getByTestId("checklist-search").fill("venue");
    await expect(page.getByRole("textbox", { name: cell(M.item, "Book the venue") })).toBeVisible();
    await expect(page.getByRole("textbox", { name: cell(M.item, "Order the badges") })).toHaveCount(
      0,
    );

    await page.getByTestId("manage-columns").click();
    await page.getByTestId("columns-dialog-delete").click();
    const confirm = page.getByRole("dialog", { name: C.deleteColumn });
    await expect(confirm.getByText(C.deleteColumnPrompt("Owner"))).toBeVisible();
    await confirm.getByRole("button", { name: messages.actions.delete }).click();
    await expect(header(page, "Owner")).toHaveCount(0, {
      timeout: 30_000,
    });
  });
});
