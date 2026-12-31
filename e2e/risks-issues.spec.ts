import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { expectListed, expectNotListed, waitForHydrated } from "./support/datasheet";
import { expectFocusOnInvalid } from "./support/form";

/**
 * Risks & issues register (#14, ADR-0050) — project-scoped route
 * /projects/2/risks-issues. Create happy path in the URL-synced sheet,
 * validation failure, deep link, edit, category filter, axe scans.
 * Runs as e2e-pm (storage state from auth.setup.ts — no extra logins, LESSONS §12).
 * Seeded records: ids 1-2, both on project 2 (seed 015_risk_issue.sql), Category=Issue.
 *   id=1: Status=Closed, Priority=High, Impact=Low, Probability=High,
 *         Description="Adding risk/issues raises an error in the code, project id was missing"
 *   id=2: Status="In Progress", Priority=High, Probability=High,
 *         Description='Clicking "New Item" in Finanacials takes user to parking lot items'
 * Both descriptions are stored as HTML, so the list shows their text without the markup.
 */

/** The description field is a rich-text editor, not an input: type into its body. */
async function fillDescription(form: Locator, text: string) {
  const editor = form.getByRole("textbox", { name: messages.risksIssues.description });
  await editor.click();
  await editor.fill(text);
}

test("create a risk happy path — it appears in the list", async ({ page }) => {
  const description = `E2E risk ${Date.now()}`;
  await page.goto("/projects/2/risks-issues");
  await page.getByTestId("new-risk-issue").click();
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  await fillDescription(form, description);
  // A new record starts as an open risk.
  await expect(form.getByLabel(messages.risksIssues.category, { exact: true })).toHaveValue("Risk");
  await expect(form.getByLabel(messages.risksIssues.status, { exact: true })).toHaveValue("Open");
  await page.getByTestId("risk-issue-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible();
  await expect(form).toHaveCount(0); // sheet closed, ?id= cleared

  await page.goto(`/projects/2/risks-issues?q=${encodeURIComponent(description)}`);
  await expectListed(page, description);
});

test("validation failure — an empty description shows the error summary", async ({ page }) => {
  await page.goto("/projects/2/risks-issues?id=new");
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  await page.getByTestId("risk-issue-save").click();
  const summary = page.getByRole("alert").filter({ hasText: messages.errors.summaryTitle });
  await expect(summary).toBeVisible();
  await expectFocusOnInvalid(form.locator(":focus"));
});

test("the due date may not precede the date identified", async ({ page }) => {
  await page.goto("/projects/2/risks-issues?id=new");
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  await fillDescription(form, `E2E date order ${Date.now()}`);
  await form.getByLabel(messages.risksIssues.dateIdentified).fill("2026-04-01");
  const due = form.getByLabel(messages.risksIssues.dueDate);
  await due.fill("2026-03-01");
  await due.blur();
  await page.getByTestId("risk-issue-save").click();
  // The record is refused and the sheet stays open. The summary above the form says only that it
  // could not be saved; the reason is on the field that carries it.
  await expect(form).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: messages.errors.summaryTitle }),
  ).toBeVisible();
  await expect(form.locator('[data-field="dueDate"]')).toContainText(
    messages.errors.dateOrder(messages.risksIssues.dueDate, messages.risksIssues.dateIdentified),
  );
});

test("sheet is URL-synced — deep link ?id=1 opens the seeded record", async ({ page }) => {
  await page.goto("/projects/2/risks-issues?id=1");
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  // Seeded id 1 carries HTML; the editor shows its words, not its markup.
  await expect(form).toContainText("project id was missing");
  await expect(form.getByLabel(messages.risksIssues.status, { exact: true })).toHaveValue("Closed");
});

test("edit a seeded record — the new text persists in the list", async ({ page }) => {
  await page.goto("/projects/2/risks-issues?id=2");
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  const updated = `Updated ${Date.now()}`;
  await fillDescription(form, updated);
  await page.getByTestId("risk-issue-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
  ).toBeVisible();
  await expect(form).toHaveCount(0);

  await page.goto(`/projects/2/risks-issues?q=${encodeURIComponent(updated)}`);
  await expectListed(page, updated);
});

/** The loaded editor, not the box that holds keys typed while it loads. */
const editorIn = (holder: Locator) => holder.locator('[contenteditable="true"]');

async function typeNewRisk(page: Page, text: string) {
  await page.goto("/projects/2/risks-issues");
  const row = page.getByTestId("datasheet-add-row");
  const cell = row.getByRole("button", {
    name: messages.datasheet.newEntryField(messages.risksIssues.description),
  });
  await waitForHydrated(cell);
  await cell.click();
  const panel = page.getByTestId("rich-cell-panel");
  await editorIn(panel).fill(text);
  return { row, cell, panel };
}

const addButton = (row: Locator) => row.getByRole("button", { name: messages.datasheet.addEntry });

test("new-entry row: one press of the tick adds the text still in the editor", async ({ page }) => {
  const description = `E2E tick risk ${Date.now()}`;
  const { row } = await typeNewRisk(page, description);
  await addButton(row).click();
  await expect(row.getByTestId("datasheet-not-added")).toHaveCount(0);
  await expect(row).not.toContainText(description);
  await expect(row.locator("[data-rich-cell]").first()).toBeFocused();
  await expectListed(page, description);
});

test("new-entry row: tab on, choose a priority, one press of the tick adds", async ({ page }) => {
  const description = `E2E tab risk ${Date.now()}`;
  const { row, panel } = await typeNewRisk(page, description);
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: messages.datasheet.largerEditor })).toBeFocused();
  await row
    .getByRole("combobox", {
      name: messages.datasheet.newEntryField(messages.risksIssues.priority),
    })
    .selectOption({ index: 1 });
  await addButton(row).click();
  await expect(row.getByTestId("datasheet-not-added")).toHaveCount(0);
  await expectListed(page, description);
});

test("new-entry row: Escape and Cancel drop the typed text", async ({ page }) => {
  const { row, cell, panel } = await typeNewRisk(page, "Dropped by Escape");
  await expect(row.getByTestId("datasheet-not-added")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(row.getByTestId("datasheet-not-added")).toHaveCount(0);
  await expect(addButton(row)).toBeDisabled();

  await cell.click();
  await editorIn(panel).fill("Dropped by Cancel");
  await panel.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(row.getByTestId("datasheet-not-added")).toHaveCount(0);
  await expect(row).not.toContainText("Dropped by");
});

test("new-entry row: text saved from the larger editor is added", async ({ page }) => {
  const description = `E2E larger risk ${Date.now()}`;
  const { row, panel } = await typeNewRisk(page, "Draft");
  await panel.getByRole("button", { name: messages.datasheet.largerEditor }).click();
  const zoom = page.getByTestId("rich-cell-zoom");
  await editorIn(zoom).fill(description);
  await page.getByTestId("rich-cell-save").click();
  await expect(zoom).toHaveCount(0);
  await addButton(row).click();
  await expectListed(page, description);
});

test("letters typed while the editor loads are kept", async ({ page }) => {
  await page.goto("/projects/2/risks-issues");
  const row = page.getByTestId("datasheet-add-row");
  const cell = row.getByRole("button", {
    name: messages.datasheet.newEntryField(messages.risksIssues.description),
  });
  await waitForHydrated(cell);
  await cell.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Typed at once, with spaces");
  await expect(editorIn(page.getByTestId("rich-cell-panel"))).toHaveText(
    "Typed at once, with spaces",
  );
});

test("Cancel in the larger editor goes back to the text it opened with", async ({ page }) => {
  const { panel } = await typeNewRisk(page, "Small");
  await panel.getByRole("button", { name: messages.datasheet.largerEditor }).click();
  const zoom = page.getByTestId("rich-cell-zoom");
  await editorIn(zoom).fill("Small and more");
  await page.getByRole("dialog").getByRole("button", { name: messages.actions.cancel }).click();
  await expect(editorIn(panel)).toHaveText("Small");
});

test("Ctrl+S saves an open cell", async ({ page }) => {
  const description = `E2E shortcut risk ${Date.now()}`;
  await typeNewRisk(page, description);
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("rich-cell-panel")).toHaveCount(0);
  await page
    .getByTestId("datasheet-add-row")
    .getByRole("button", { name: messages.datasheet.addEntry })
    .click();
  await expectListed(page, description);
});

test("a save from a second tab is not replaced by the first", async ({ page, context }) => {
  const description = `E2E two tabs ${Date.now()}`;
  const { row } = await typeNewRisk(page, description);
  await addButton(row).click();
  await expectListed(page, description);
  const listed = `/projects/2/risks-issues?q=${encodeURIComponent(description)}`;
  const descriptionCell = (on: Page) =>
    on.getByRole("row").filter({ hasText: description }).locator("[data-rich-cell]").first();

  await page.goto(listed);
  await waitForHydrated(descriptionCell(page));
  await descriptionCell(page).click();
  await editorIn(page.getByTestId("rich-cell-panel")).fill(`${description} first`);

  const second = await context.newPage();
  await second.goto(listed);
  await waitForHydrated(descriptionCell(second));
  await descriptionCell(second).click();
  await editorIn(second.getByTestId("rich-cell-panel")).fill(`${description} second`);
  await second.getByTestId("rich-cell-save").click();
  await expect(second.getByTestId("rich-cell-panel")).toHaveCount(0);

  await page.bringToFront();
  await expect(page.getByText(`${description} second`).first()).toBeAttached();
  await page.getByTestId("rich-cell-save").click();
  await expect(
    page.getByTestId("toast-error").filter({ hasText: messages.errors.CONFLICT }).first(),
  ).toBeVisible();
  await expect(editorIn(page.getByTestId("rich-cell-panel"))).toHaveText(`${description} first`);
  await second.reload();
  await expectListed(second, `${description} second`);
});

test("category filter — Risk only shows Risk rows", async ({ page }) => {
  // A Risk of this run's own, so the filter has something to keep.
  const description = `E2E filter risk ${Date.now()}`;
  await page.goto("/projects/2/risks-issues?id=new");
  const form = page.getByTestId("risk-issue-form");
  await expect(form).toBeVisible();
  await fillDescription(form, description);
  await form.getByLabel(messages.risksIssues.category, { exact: true }).selectOption("Risk");
  await page.getByTestId("risk-issue-save").click();
  await expect(form).toHaveCount(0);

  await page.goto("/projects/2/risks-issues");
  await page.getByRole("heading", { name: messages.risksIssues.title }).waitFor();
  await page.getByTestId("filter-category").selectOption("Risk");
  await expect(page).toHaveURL(/category=Risk/);

  await expectListed(page, description);
  // Both seeded records are Issues, so neither survives the Risk filter.
  await expectNotListed(page, "project id was missing");
});

test("axe scan on the risks & issues list has no serious or critical violations", async ({
  page,
}) => {
  await page.goto("/projects/2/risks-issues");
  await expect(page.getByRole("heading", { name: messages.risksIssues.title })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test("axe scan on the sheet has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects/2/risks-issues?id=1");
  await expect(page.getByTestId("risk-issue-form")).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});
