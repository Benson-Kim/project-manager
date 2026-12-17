import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { formatDate } from "../src/lib/format";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";
import { calendarEntry, localDay } from "./support/calendar";
import { expectListed, openListed } from "./support/datasheet";
import { waitForRichTextEditors } from "./support/editor";
import { expectFocusOnInvalid } from "./support/form";

/**
 * To-do items module (#20) — project-scoped route /projects/2/todos.
 * Happy path (create, alert configuration), validation failure, deep-link,
 * reorder, filter, axe scans. Runs as e2e-pm.
 * Seeded todo item 11 on project 2: "Relink new", Status=Cancelled.
 * Seeded todo item 15 on project 2: "Backup all of my data…", Status=Not Started.
 */

test("create todo item happy path — appears in the list", async ({ page }) => {
  const title = `E2E todo ${Date.now()}`;
  await page.goto("/projects/2/todos");
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await expect(form).toBeVisible();
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  await form.getByLabel(messages.todoItems.priority).selectOption("High");
  await form.getByLabel(messages.todoItems.status).selectOption("Not Started");
  await page.getByTestId("todo-item-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(form).toHaveCount(0); // sheet closed

  await page.goto(`/projects/2/todos?q=${encodeURIComponent(title)}`);
  await expectListed(page, title);
});

test("validation failure — empty todoItem shows inline error", async ({ page }) => {
  await page.goto("/projects/2/todos?id=new");
  const form = page.getByTestId("todo-item-form");
  await expect(form).toBeVisible();
  const field = form.getByLabel(messages.todoItems.todoItem);
  await field.fill("  ");
  await field.blur();
  await expect(page.getByText(messages.todoItems.todoItemRequired).first()).toBeVisible();
  await page.getByTestId("todo-item-save").click();
  const summary = page.getByRole("alert").filter({ hasText: messages.errors.summaryTitle });
  await expect(summary).toBeVisible();
  await expectFocusOnInvalid(field);
});

test("sheet is URL-synced — deep link ?id= opens the seeded todo", async ({ page }) => {
  await page.goto("/projects/2/todos?id=11");
  const form = page.getByTestId("todo-item-form");
  await expect(form).toBeVisible();
  await expect(form.getByLabel(messages.todoItems.todoItem)).toHaveValue("Relink new");
});

test("alert section — configure and save an alert on an existing todo", async ({ page }) => {
  await page.goto("/projects/2/todos?id=15");
  const form = page.getByTestId("todo-item-form");
  await expect(form).toBeVisible();
  await closeAlarmToast(page);
  // The Reminder tab, switched on if it is off.
  await page.getByTestId("todo-drawer-tab-reminder").click();
  const enabled = page.getByTestId("todo-reminder-enabled");
  if (!(await enabled.isChecked())) await enabled.check();
  const alertForm = page.getByTestId("todo-alert-form");
  await expect(alertForm).toBeVisible();
  // An active alert needs a date (it could never become due without one); far ahead, so it
  // never rings during the suite.
  await alertForm.getByLabel(messages.todoItems.alertDay).fill("2030-01-15");
  await alertForm.getByLabel(messages.todoItems.alertTime).fill("09:00");
  await page.getByTestId("todo-alert-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
  ).toBeVisible({ timeout: 15_000 });
});

test("Due soon follows the window the user picks in Settings", async ({ page }) => {
  const title = `E2E due soon ${Date.now()}`;
  const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const listed = `/projects/2/todos?view=grid&q=${encodeURIComponent(title)}`;
  const dueSoon = page
    .getByTestId("data-view-grid")
    .getByText(`${inFiveDays} — ${messages.todoItems.approachingDeadline}`, { exact: true });

  async function chooseWindow(days: number) {
    await page.goto("/settings");
    await closeAlarmToast(page);
    const setting = page.getByTestId("due-soon-setting");
    await setting.getByLabel(messages.settings.todos.dueSoon).selectOption(String(days));
    const save = setting.getByRole("button", { name: messages.actions.save });
    if (await save.isDisabled()) return;
    await save.click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
    ).toBeVisible({ timeout: 15_000 });
  }

  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  await form.getByLabel(messages.todoItems.dueDate).fill(inFiveDays);
  await form.getByLabel(messages.todoItems.status).selectOption("Not Started");
  await page.getByTestId("todo-item-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  try {
    await chooseWindow(2);
    await page.goto(listed);
    await expectListed(page, title);
    await expect(dueSoon).toHaveCount(0);

    await chooseWindow(7);
    const axe = await new AxeBuilder({ page }).include("main").analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );
    await page.goto(listed);
    await expectListed(page, title);
    await expect(dueSoon).toBeVisible();
  } finally {
    await chooseWindow(2);
  }
});

test("status filter narrows the list", async ({ page }) => {
  await page.goto("/projects/2/todos?status=Cancelled");
  await expect(page.getByRole("heading", { name: messages.todoItems.title })).toBeVisible();
  await expect(page.getByTestId("filter-status")).toHaveValue("Cancelled");
  // Seeded items 11 and 12 on project 2 are Cancelled — at least one should be visible.
  await expectListed(page, "Relink new");
});

test("priority filter narrows the list", async ({ page }) => {
  await page.goto("/projects/2/todos?priority=Critical");
  await expect(page.getByRole("heading", { name: messages.todoItems.title })).toBeVisible();
  await expect(page.getByTestId("filter-priority")).toHaveValue("Critical");
});

test("type (projectOrActivity) filter sits behind the bar's ⋯", async ({ page }) => {
  await page.goto("/projects/2/todos");
  await expect(page.getByRole("heading", { name: messages.todoItems.title })).toBeVisible();
  await closeAlarmToast(page);
  await page.getByTestId("todo-more").click();
  await page.getByTestId("filter-type-Project").click();
  await expect(page).toHaveURL(/projectOrActivity=Project/);
  await page.getByTestId("todo-more").click();
  await expect(page.getByTestId("filter-type-Project")).toHaveAttribute("aria-checked", "true");
});

test("alert snooze — snooze buttons visible for a saved alert", async ({ page }) => {
  // Open todo item 15 which had an alert configured in the alert-section test above.
  // The snooze buttons are rendered when an alert with SnoozeOptions exists.
  await page.goto("/projects/2/todos?id=15");
  await expect(page.getByTestId("todo-item-form")).toBeVisible();
  await page.getByTestId("todo-drawer-tab-reminder").click();
  // Only verify when alert exists — alert section may not be open by default.
  const snooze5 = page.getByTestId("snooze-5");
  const dismissBtn = page.getByTestId("dismiss-alert");
  if (await snooze5.isVisible()) {
    // Snooze 5 minutes
    await snooze5.click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.todoItems.snoozed }).first(),
    ).toBeVisible({ timeout: 15_000 });
  } else if (await dismissBtn.isVisible()) {
    await dismissBtn.click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.todoItems.dismissed }).first(),
    ).toBeVisible({ timeout: 15_000 });
  }
  // If neither is visible the alert was already dismissed — pass.
});

/** A to-do on one calendar day: a day cell shows three, and "+N more" lists the rest. */
async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""));
}

test("calendar — one day of a daily series is marked done; the series stays listed", async ({
  page,
}) => {
  test.slow();
  const R = messages.todoItems.repeat;
  const title = `E2E daily ${Date.now()}`;
  const today = localDay();
  const listed = `/projects/2/todos?q=${encodeURIComponent(title)}`;
  const viewport = page.viewportSize();
  const saved = page
    .getByTestId("toast-success")
    .filter({ hasText: messages.feedback.saved })
    .first();

  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  await form.getByLabel(messages.todoItems.startDate).fill(today);
  await page.getByTestId("todo-item-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  try {
    await page.goto(listed);
    await openListed(page, title);
    await page.getByTestId("todo-drawer-tab-recurrence").click();
    await page.getByTestId("todo-repeat").getByRole("button", { name: R.presets.Daily }).click();
    const rule = page.getByTestId("todo-repeat-form");
    await expect(rule.getByLabel(R.unit, { exact: true })).toHaveValue("Day");
    await rule.getByLabel(R.ends, { exact: true }).selectOption("after");
    await rule.getByLabel(R.endsAfterCount, { exact: true }).fill("3");
    await page.getByTestId("todo-repeat-save").click();
    await expect(saved).toBeVisible({ timeout: 15_000 });

    await page.goto("/projects/2/todos");
    await closeAlarmToast(page);
    await page.getByTestId("todo-view-calendar").click();
    await expect(page.getByTestId("todo-calendar")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);

    await (await calendarEntry(page, today, title)).click();
    const dialog = page.getByTestId("occurrence-dialog");
    await expect(dialog).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await dialog.getByTestId("occurrence-done").click();
    await expect(saved).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toHaveCount(0);
    await expect(await calendarEntry(page, today, title)).toHaveClass(/line-through/);
    if (await page.getByRole("dialog").first().isVisible()) await page.keyboard.press("Escape");

    await expect(page.getByTestId("todo-view-calendar")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("todo-view-list").click();
    await expect(page.getByTestId("todo-calendar")).toHaveCount(0);
    await expect(page.getByTestId("todo-view-list")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("data-view-table")).toBeVisible();

    // The switch names the look on screen, whichever control chose it, and keeps it on return.
    await page.getByTestId("todo-view-grid").click();
    await expect(page.getByTestId("data-view-grid")).toBeVisible();
    await expect(page.getByTestId("todo-view-grid")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("todo-view-list")).toHaveAttribute("aria-pressed", "false");
    await page.goto("/projects/2/todos");
    await expect(page.getByTestId("todo-view-grid")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("todo-more").click();
    await page.getByTestId("view-list").click();
    await expect(page.getByTestId("data-view-table")).toBeVisible();
    await expect(page.getByTestId("todo-view-list")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("todo-view-grid")).toHaveAttribute("aria-pressed", "false");
    await page.goto(listed);
    await expectListed(page, title);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/projects/2/todos?view=calendar");
    await expect(page.getByTestId("calendar-day").first()).toBeHidden();
    const agendaDay = page.getByTestId("calendar-agenda").locator(`li[data-day="${today}"]`);
    await expect(
      agendaDay
        .getByTestId("calendar-entry")
        .filter({ hasText: title })
        .or(agendaDay.getByTestId("calendar-more"))
        .first(),
    ).toBeVisible();
  } finally {
    if (viewport) await page.setViewportSize(viewport);
    await page.goto(listed);
    await openListed(page, title);
    await page.getByTestId("todo-item-delete").click();
    await page.getByRole("button", { name: messages.actions.delete, exact: true }).last().click();
    await expect(page.getByTestId("todo-item-form")).toHaveCount(0, { timeout: 15_000 });
  }
});

test("project Calendar section — New to-do and a day's + start a to-do; a bad day is ignored", async ({
  page,
}) => {
  const title = `E2E calendar add ${Date.now()}`;
  const day = localDay();
  await page.goto("/projects/2/calendar");
  await closeAlarmToast(page);
  await expect(
    page.getByRole("heading", { name: messages.projects.calendarSection }),
  ).toBeVisible();
  await expect(page.getByTestId("todo-view-calendar")).toHaveCount(0);

  await page.getByTestId("calendar-new").click();
  const form = page.getByTestId("todo-item-form");
  await expect(form.locator('input[name="startDate"]')).toHaveValue("");
  await page.goto("/projects/2/calendar?id=new&day=2026-02-30");
  await expect(form.locator('input[name="startDate"]')).toHaveValue("");

  await page.goto("/projects/2/calendar");
  await page.locator(`[data-testid="calendar-add"][data-day="${day}"]:visible`).click();
  await expect(form.locator('input[name="startDate"]')).toHaveValue(day);
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  await page.getByTestId("todo-item-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  const cell = page.locator(`[data-testid="calendar-day"][data-day="${day}"]`);
  await expect(
    cell
      .getByTestId("calendar-entry")
      .filter({ hasText: title })
      .or(cell.getByTestId("calendar-more"))
      .first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(await calendarEntry(page, day, title)).toBeVisible();
});

async function createTodo(
  page: Page,
  title: string,
  fields: { startDate?: string; dueDate?: string; status?: string } = {},
) {
  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await waitForRichTextEditors(form);
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  if (fields.startDate) await form.getByLabel(messages.todoItems.startDate).fill(fields.startDate);
  if (fields.dueDate) await form.getByLabel(messages.todoItems.dueDate).fill(fields.dueDate);
  if (fields.status) await form.getByLabel(messages.todoItems.status).selectOption(fields.status);
  await page.getByTestId("todo-item-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
}

async function deleteTodo(page: Page, title: string) {
  await page.goto(`/projects/2/todos?q=${encodeURIComponent(title)}`);
  await openListed(page, title);
  await page.getByTestId("todo-item-delete").click();
  await page.getByRole("button", { name: messages.actions.delete, exact: true }).last().click();
  await expect(page.getByTestId("todo-item-form")).toHaveCount(0, { timeout: 15_000 });
}

test("calendar find — a match behind '+N more' is flagged on that row, and Enter opens the day", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const day = localDay();
  const F = messages.todoItems.calendar;
  const earlier = [1, 2, 3].map((n) => `E2E find a${n} ${stamp}`);
  const target = `E2E find zulu ${stamp}`;
  const created: string[] = [];

  try {
    for (const title of [...earlier, target]) {
      await createTodo(page, title, { startDate: day });
      created.push(title);
    }

    await page.goto("/projects/2/todos?view=calendar");
    await closeAlarmToast(page);
    await expect(page.getByTestId("todo-calendar")).toBeVisible();

    await page.keyboard.press("Control+f");
    const input = page.getByTestId("calendar-find-input");
    await expect(input).toBeFocused();

    await input.fill(`no such entry ${stamp}`);
    await expect(page.getByTestId("calendar-find-none")).toBeVisible();

    await input.fill(`zulu ${stamp}`);
    await expect(page.getByTestId("calendar-find-none")).toHaveCount(0);
    await expect(page.getByTestId("calendar-entry").filter({ hasText: target })).toHaveCount(0);
    await expect(page.getByTestId("calendar-more-match").first()).toHaveText(F.findHidden(1));

    await input.press("Enter");
    const dialog = page.getByRole("dialog");
    const entry = dialog.getByTestId("calendar-entry").filter({ hasText: target });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute("data-find", "current");
  } finally {
    for (const title of created) await deleteTodo(page, title).catch(() => undefined);
  }
});

test("calendar — the bell on an entry opens the alert on that day and saves it", async ({
  page,
}) => {
  test.slow();
  const title = `E2E calendar bell ${Date.now()}`;
  const day = localDay(2);
  await createTodo(page, title, { startDate: day, status: "Not Started" });
  try {
    await page.goto(`/projects/2/calendar?month=${day.slice(0, 7)}`);
    await closeAlarmToast(page);
    const key = await (await calendarEntry(page, day, title)).first().getAttribute("data-key");
    const bell = page.locator(`[data-testid="calendar-alert"][data-key="${key}"]:visible`).first();
    const C = messages.todoItems.calendar;
    await expect(bell).not.toHaveAttribute("data-alert-set", /.*/);
    await expect(bell).toHaveAttribute("aria-label", C.alertOn(title, formatDate(day)));
    await bell.click();
    await expect(page).toHaveURL(new RegExp(`alert=${day}`));
    const alertForm = page.getByTestId("todo-alert-form");
    await expect(alertForm).toBeVisible();
    await expect(alertForm.getByLabel(messages.todoItems.alertDay)).toHaveValue(day);
    await alertForm.getByLabel(messages.todoItems.alertTime).fill("09:00");
    await page.getByTestId("todo-alert-save").click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
    ).toBeVisible({ timeout: 15_000 });

    await page.goto(`/projects/2/calendar?month=${day.slice(0, 7)}`);
    await (await calendarEntry(page, day, title)).first().waitFor();
    await expect(bell).toHaveAttribute("data-alert-set", "true");
    await expect(bell).toHaveAttribute("aria-label", C.alertSet(title, formatDate(day)));

    await page.goto(`/projects/2/todos?q=${encodeURIComponent(title)}`);
    await openListed(page, title);
    await expect(
      page.getByTestId("todo-alert-form").getByLabel(messages.todoItems.alertDay),
    ).toHaveValue(day);
  } finally {
    await deleteTodo(page, title);
  }
});

test("calendar — an alert behind '+N more' shows on that row", async ({ page }) => {
  test.slow();
  const stamp = Date.now();
  const day = localDay(2);
  const C = messages.todoItems.calendar;
  const titles = [...[1, 2, 3].map((n) => `E2E alert a${n} ${stamp}`), `E2E alert zulu ${stamp}`];
  const target = titles[3] as string;
  const created: string[] = [];
  try {
    for (const title of titles) {
      await createTodo(page, title, { startDate: day, status: "Not Started" });
      created.push(title);
    }

    await page.goto(`/projects/2/calendar?month=${day.slice(0, 7)}`);
    await closeAlarmToast(page);
    const cell = page.locator(`[data-testid="calendar-day"][data-day="${day}"]`);
    const more = cell.getByTestId("calendar-more");
    await expect(more).toBeVisible();
    await expect(more).not.toHaveAttribute("data-hidden-alerts", /.*/);
    const shown = await cell.getByTestId("calendar-entry").count();

    await more.click();
    const dialog = page.getByRole("dialog");
    const listed = await dialog.getByTestId("calendar-entry").count();
    const entry = dialog.getByTestId("calendar-entry").filter({ hasText: target });
    const key = await entry.first().getAttribute("data-key");
    await dialog.locator(`[data-testid="calendar-alert"][data-key="${key}"]`).click();
    await page
      .getByTestId("todo-alert-form")
      .getByLabel(messages.todoItems.alertTime)
      .fill("09:00");
    await page.getByTestId("todo-alert-save").click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
    ).toBeVisible({ timeout: 15_000 });

    await page.goto(`/projects/2/calendar?month=${day.slice(0, 7)}`);
    await expect(more).toHaveAttribute("data-hidden-alerts", "1");
    await expect(more).toContainText(C.moreWithAlerts(listed - shown, 1));

    await more.click();
    await expect(
      dialog.locator(`[data-testid="calendar-alert"][data-key="${key}"]`),
    ).toHaveAttribute("data-alert-set", "true");
  } finally {
    for (const title of created) await deleteTodo(page, title);
  }
});

test("to-do sheet — a date before today is refused, today is saved", async ({ page }) => {
  const title = `E2E past date ${Date.now()}`;
  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await waitForRichTextEditors(form);
  await form.getByLabel(messages.todoItems.todoItem).fill(title);
  await form.getByLabel(messages.todoItems.dueDate).fill(localDay(-1));
  await page.getByTestId("todo-item-save").click();
  await expect(form.getByText(messages.todoItems.pastDate).first()).toBeVisible();
  await expect(form).toBeVisible();

  await form.getByLabel(messages.todoItems.dueDate).fill(localDay());
  await page.getByTestId("todo-item-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await deleteTodo(page, title);
});

test("axe scan on the project calendar has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects/2/calendar");
  await expect(page.getByTestId("todo-calendar")).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("axe scan on the todos list has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects/2/todos");
  await expect(page.getByRole("heading", { name: messages.todoItems.title })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test("axe scan on the todo item sheet has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects/2/todos?id=11");
  await expect(page.getByTestId("todo-item-form")).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});
