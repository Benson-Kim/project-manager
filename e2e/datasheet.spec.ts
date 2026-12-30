import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { escapeRegExp, waitForHydrated } from "./support/datasheet";
import { expectFocusOnInvalid } from "./support/form";
import { tool } from "./support/tools";

/**
 * Datasheet mode of the DataView (ADR-0023) and the dropdown-list editor
 * Runs as e2e-pm, Manager on project 2.
 * The list editor is exercised on the kitchen sink (local lists), so no Admin
 * login is spent (login budget, LESSONS §13).
 */
const KD = messages.keyDeliverables;
const newEntry = (column: string) => messages.datasheet.newEntryField(column);
const cell = (column: string, row: string) =>
  new RegExp(`^${escapeRegExp(messages.datasheet.cellLabel(column, row))}$`);

/** The datasheet's column headers, in the order they are rendered. */
function headerCells(page: Page) {
  return page.getByTestId("data-view-table").locator("thead th[data-column]");
}

/** The header labels as toHaveText compares them (it normalizes whitespace). */
async function headerOrder(page: Page): Promise<string[]> {
  const labels = await headerCells(page).allTextContents();
  return labels.map((text) => text.replace(/\s+/g, " ").trim());
}

const layoutDialog = (page: Page) =>
  page.getByRole("dialog").filter({ has: page.getByTestId("column-order-list") });

/**
 * The answer to the layout save (a server action, the only POST these pages send then). The
 * save does not hold the dialog open, so a reload sent before it is answered can read the
 * order from before it on a slow server.
 */
const layoutSaved = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && !!response.request().headers()["next-action"],
  );

/**
 * Moves the third column up one place through the "Table layout" dialog, and
 * answers the order before the move and the order it leaves. The third is the
 * one moved because the first cannot move up at all.
 *
 * A layout is stored per user per module, so a caller restores the default with
 * restoreDefaultLayout before it finishes.
 */
async function moveThirdColumnUp(page: Page): Promise<{ before: string[]; after: string[] }> {
  await expect(page.getByTestId("data-view-table")).toBeVisible();
  const before = await headerOrder(page);
  expect(before.length).toBeGreaterThan(3);
  const after = [...before];
  const [third] = after.splice(2, 1);
  after.splice(1, 0, third!);

  await (await tool(page, "table-layout")).click();
  const dialog = layoutDialog(page);
  await expect(dialog.getByTestId("column-order-list")).toBeVisible();
  await dialog.getByRole("button", { name: messages.datasheet.moveColumnUp(before[2]!) }).click();
  const saved = layoutSaved(page);
  await dialog.getByRole("button", { name: messages.actions.save, exact: true }).click();
  await expect(dialog).toBeHidden();
  await saved;
  return { before, after };
}

/** "Reset to default" puts the module's own order back, on the page and stored. */
async function restoreDefaultLayout(page: Page, before: readonly string[]): Promise<void> {
  await (await tool(page, "table-layout")).click();
  const dialog = layoutDialog(page);
  const saved = layoutSaved(page);
  await dialog.getByRole("button", { name: messages.datasheet.resetLayout }).click();
  await expect(dialog).toBeHidden();
  await expect(headerCells(page)).toHaveText([...before]);
  await saved;
  await page.reload();
  await expect(headerCells(page)).toHaveText([...before]);
}

async function addDeliverable(page: Page, requirement: string) {
  await page.goto("/projects/2/deliverables?view=list");
  const addRow = page.getByTestId("datasheet-add-row");
  await expect(addRow).toBeVisible();
  const field = addRow.getByRole("textbox", { name: newEntry(KD.deliverable) });
  await expect(field).toHaveAttribute("placeholder", KD.placeholders.deliverable);
  await field.fill(requirement);
  await addRow.getByRole("combobox", { name: newEntry(KD.status) }).selectOption("Pending");
  await field.press("Enter");
  // The row clears for the next entry once the record is saved.
  await expect(field).toHaveValue("");
}

test("new-entry row: Enter adds the record and clears the row", async ({ page }) => {
  const requirement = `E2E datasheet ${Date.now()}`;
  await addDeliverable(page, requirement);
  await page.goto(`/projects/2/deliverables?view=list&q=${encodeURIComponent(requirement)}`);
  await expect(page.getByRole("textbox", { name: cell(KD.deliverable, requirement) })).toHaveValue(
    requirement,
  );
  await expect(page.getByRole("combobox", { name: cell(KD.status, requirement) })).toHaveValue(
    "Pending",
  );
});

test("new-entry row: it says it is not added, and leaving the page asks first", async ({
  page,
}) => {
  await page.goto("/projects/2/deliverables?view=list");
  const addRow = page.getByTestId("datasheet-add-row");
  const field = addRow.getByRole("textbox", { name: newEntry(KD.deliverable) });
  await expect(addRow.getByTestId("datasheet-not-added")).toHaveCount(0);
  await field.fill("Only typed");
  await expect(addRow.getByTestId("datasheet-not-added")).toBeInViewport();

  await page
    .getByTestId("sidebar")
    .getByRole("link", { name: messages.nav.dashboard, exact: true })
    .click();
  const ask = page.getByRole("dialog", { name: messages.feedback.unsavedChangesTitle });
  await ask.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(field).toHaveValue("Only typed");

  await page
    .getByTestId("sidebar")
    .getByRole("link", { name: messages.nav.dashboard, exact: true })
    .click();
  await ask.getByRole("button", { name: messages.feedback.discard }).click();
  await page.waitForURL("/");
});

test("a cell saves in place and keeps its value after reload", async ({ page }) => {
  const requirement = `E2E cell ${Date.now()}`;
  await addDeliverable(page, requirement);
  await page.goto(`/projects/2/deliverables?view=list&q=${encodeURIComponent(requirement)}`);

  await page.getByRole("combobox", { name: cell(KD.priority, requirement) }).selectOption("Low");
  await expect(page.getByText(messages.datasheet.saved(KD.priority))).toBeAttached();

  const text = page.getByRole("textbox", { name: cell(KD.deliverable, requirement) });
  await text.fill(`${requirement} edited`);
  await text.press("Escape");
  await expect(text).toHaveValue(requirement);

  await page.reload();
  await expect(page.getByRole("combobox", { name: cell(KD.priority, requirement) })).toHaveValue(
    "Low",
  );
});

test("a refused save lands on the cell or new-entry field to fix", async ({ page }) => {
  const requirement = `E2E refused ${Date.now()}`;
  await addDeliverable(page, requirement);
  await page.goto(`/projects/2/deliverables?view=list&q=${encodeURIComponent(requirement)}`);
  const refused = page.getByTestId("toast-error").filter({ hasText: KD.deliverableRequired });

  const text = page.getByRole("textbox", { name: cell(KD.deliverable, requirement) });
  await waitForHydrated(text);
  await text.fill("");
  await text.press("Enter");
  await expect(refused.first()).toBeVisible();
  await expect(text).toHaveValue(requirement);
  await expectFocusOnInvalid(text);

  const addRow = page.getByTestId("datasheet-add-row");
  await addRow.getByRole("combobox", { name: newEntry(KD.status) }).selectOption("Pending");
  await addRow.getByRole("button", { name: messages.datasheet.addEntry }).click();
  await expectFocusOnInvalid(addRow.getByRole("textbox", { name: newEntry(KD.deliverable) }));
});

test("a project manager edits dropdown lists: the header carets are there", async ({ page }) => {
  // Admins and Managers of a live project may edit every list (dbo.ufn_LookupList_CanEdit), a
  // stopgap until the role × permission matrix (docs/PLAN.md §12). e2e-pm is Manager on project 2.
  await page.goto("/projects/2/deliverables?view=list");
  await expect(page.getByTestId("data-view-table")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit dropdown list:/ }).first()).toBeVisible();
});

test("datasheet list view has no serious or critical axe violations", async ({ page }) => {
  await page.goto("/projects/2/deliverables?view=list");
  await expect(page.getByTestId("datasheet-add-row")).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(blocking).toEqual([]);
});

test("the header caret edits a list and every select updates at once (kitchen sink)", async ({
  page,
}) => {
  await page.goto("/kitchen-sink?view=list");
  await expect(page.getByTestId("data-view-table")).toBeVisible();
  await page.getByRole("button", { name: messages.lookupLists.edit("Status") }).click();

  const dialog = page.getByRole("dialog", { name: messages.lookupLists.edit("Status") });
  await expect(dialog).toBeVisible();
  const results = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(
    results.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);

  await dialog.getByLabel(messages.lookupLists.newOption).fill("Blocked");
  await dialog.getByLabel(messages.lookupLists.newOption).press("Enter");
  await dialog.getByRole("button", { name: messages.lookupLists.moveUp("Blocked") }).click();
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();

  // Both the data rows and the new-entry row offer the new option without a reload.
  await expect(
    page.getByRole("combobox", { name: cell("Status", "Network refresh") }).getByRole("option", {
      name: "Blocked",
    }),
  ).toBeAttached();
  await expect(
    page
      .getByTestId("datasheet-add-row")
      .getByRole("combobox", { name: newEntry("Status") })
      .getByRole("option", { name: "Blocked" }),
  ).toBeAttached();
});

test("option colours tint cells and rows; 'Edit list…' in a cell opens the editor (kitchen sink)", async ({
  page,
}) => {
  await page.goto("/kitchen-sink?view=list");
  const table = page.getByTestId("data-view-table");
  await expect(table).toBeVisible();
  // The demo list colours rows: "In progress" is blue.
  await expect(table.locator('tbody tr[data-tone="blue"]')).toHaveCount(1);

  // "Edit list…" at the end of a cell's dropdown opens the editor without changing the value.
  const status = page.getByRole("combobox", { name: cell("Status", "Network refresh") });
  await status.selectOption({ label: messages.lookupLists.editInline });
  const dialog = page.getByRole("dialog", { name: messages.lookupLists.edit("Status") });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("combobox", { name: messages.lookupLists.color("Completed") })
    .selectOption({ label: messages.lookupLists.colors.red });
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();
  await expect(status).toHaveValue("In progress");
  await expect(table.locator('tbody tr[data-tone="red"]')).toHaveCount(1);
});

test("'Edit list…' in a form's dropdown edits the list and keeps the choice (kitchen sink)", async ({
  page,
}) => {
  await page.goto("/kitchen-sink?view=list");
  const status = page.getByRole("combobox", { name: "Status", exact: true });
  await expect(status).toHaveValue("In progress");

  await status.selectOption({ label: messages.lookupLists.editInline });
  const dialog = page.getByRole("dialog", { name: messages.lookupLists.edit("Status") });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(messages.lookupLists.newOption).fill("On hold");
  await dialog.getByLabel(messages.lookupLists.newOption).press("Enter");
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();

  await expect(status).toHaveValue("In progress");
  await expect(status.getByRole("option", { name: "On hold" })).toBeAttached();
  await status.selectOption({ label: "On hold" });
  await expect(status).toHaveValue("On hold");
});

/**
 * Serial: both tests sign in as the same user and read the same module, and a
 * datasheet layout is stored per user per module (usp_ViewPreference_SetLayout).
 * A reorder running beside the default-order assertion would rearrange the
 * table under it.
 */
test.describe.serial("daily activities in list view", () => {
  test("the client's column order, and a project filter on the cross-project page", async ({
    page,
  }) => {
    await page.goto("/projects/2/daily-activities?view=list");
    await expect(headerCells(page)).toHaveText([
      messages.projectPicker.header,
      messages.dailyActivities.requester,
      messages.dailyActivities.requestDate,
      messages.dailyActivities.contactMethod,
      messages.dailyActivities.columns.task,
      messages.dailyActivities.columns.myActivity,
      messages.dailyActivities.columns.activityDate,
      messages.dailyActivities.activityStatus,
      messages.dailyActivities.comments,
      messages.dailyActivities.columns.completeDate,
      messages.dailyActivities.timeSpent,
    ]);

    await page.goto("/daily-activities?view=list");
    await page.getByTestId("filter-project").selectOption("none");
    await expect(page).toHaveURL(/project=none/);
    // Persistent new-entry row, starting with no project.
    await expect(
      page
        .getByTestId("datasheet-add-row")
        .getByRole("combobox", { name: newEntry(messages.projectPicker.header) }),
    ).toHaveValue("");
  });

  test("table layout: a column moved in the dialog is still moved after a reload", async ({
    page,
  }) => {
    // The other half of the reorder the client reported (the to-do half is
    // below): the assertion is the order that survives a reload, never the
    // toast, which says only that a save was refused.
    await page.goto("/projects/2/daily-activities?view=list");
    const { before, after } = await moveThirdColumnUp(page);
    await expect(headerCells(page)).toHaveText(after);
    await page.reload();
    await expect(headerCells(page)).toHaveText(after);

    // Every column of this module is on both of its pages, unlike to-dos, so
    // the arrangement applies whole on the cross-project one.
    await page.goto("/daily-activities?view=list");
    await expect(headerCells(page)).toHaveText(after);

    await page.goto("/projects/2/daily-activities?view=list");
    await restoreDefaultLayout(page, before);
  });
});

test("table layout: a column edge resizes by keyboard and persists; Reset restores the default", async ({
  page,
}) => {
  // A browser sends server actions one at a time, so each arrow step's save queues behind the
  // posts this page makes as it loads — on a cold server that has taken longer than a default
  // test allows for.
  test.setTimeout(90_000);
  await page.goto("/projects/2/objectives?view=list");
  const table = page.getByTestId("data-view-table");
  await expect(table).toBeVisible();
  const handle = table.locator("thead th[data-column]").first().getByRole("separator");
  await handle.focus();
  const narrow = Number(await handle.getAttribute("aria-valuenow"));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", /\d+/);
  const width = await handle.getAttribute("aria-valuenow");
  expect(Number(width)).toBeGreaterThan(narrow);
  // Each step saves the layout, and a reload over a save still in flight would read the width
  // back before it was stored. Rather than counting the saves — a server action post carries
  // neither a readable body nor a header this test can depend on once a service worker is in
  // the way — reload until the stored width is the one on screen. That asserts what the test is
  // actually for: the width the keyboard set is the width the server kept.
  await expect(async () => {
    await page.reload();
    await expect(
      page
        .getByTestId("data-view-table")
        .locator("thead th[data-column]")
        .first()
        .getByRole("separator"),
    ).toHaveAttribute("aria-valuenow", width!);
  }).toPass({ timeout: 45_000 });

  await (await tool(page, "table-layout")).click();
  const dialog = layoutDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: messages.datasheet.resetLayout }).click();
  await expect(dialog).toBeHidden();
  // Back to the default width: the splitter reports the rendered size, not the stored one.
  await expect(
    page
      .getByTestId("data-view-table")
      .locator("thead th[data-column]")
      .first()
      .getByRole("separator"),
  ).not.toHaveAttribute("aria-valuenow", width!);
});

test("table layout: a column moved in the dialog is still moved after a reload (to-dos)", async ({
  page,
}) => {
  // Reordering a to-do or activity list was reported as not working more than
  // once, with nothing red to show it: no spec moved a column on any module.
  // What the client sees is the column springing back on the next load, so the
  // assertion is the stored order — never the toast, which says only that a
  // save was refused.
  await page.goto("/todo?view=list");
  const { before, after } = await moveThirdColumnUp(page);
  await expect(headerCells(page)).toHaveText(after);
  await page.reload();
  await expect(headerCells(page)).toHaveText(after);

  // The same arrangement on the module's other page, which has no Project
  // column: the stored order says nothing about a column it never showed.
  await page.goto("/projects/2/todos?view=list");
  await expect(headerCells(page)).toHaveText(
    after.filter((header) => header !== messages.projectPicker.header),
  );

  await page.goto("/todo?view=list");
  await restoreDefaultLayout(page, before);
});
