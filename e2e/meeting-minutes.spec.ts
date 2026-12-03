import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";

/**
 * Meeting minutes (module #10, M4): the agenda → discussion points → actions
 * tree in the meeting workspace, its open and overdue actions, and the
 * printed minutes. Runs as e2e-pm, a Manager on project 2. Each test builds
 * its own minutes on a meeting it creates; meeting 2 is on project 24, which
 * e2e-pm is not on.
 */

const M = messages.meetings;

/*
 * Every save on this page is a round trip that ends in a server re-render, so the form closing and
 * the formatted view arriving are both slower than Playwright's default wait; the helpers and the
 * assertions that follow a save allow 15 s for it.
 */

/** "New meeting" makes a draft and opens its workspace. */
async function newMeeting(page: Page) {
  await page.goto("/projects/2/meetings");
  await page.getByTestId("new-meeting").click();
  await page.waitForURL(/\/projects\/2\/meetings\/\d+$/);
  // The editor surface exists only on the client: once it shows, the page is hydrated.
  await expect(
    page.getByTestId("meeting-notes-form").getByRole("textbox", { name: M.objective, exact: true }),
  ).toBeVisible({
    timeout: 15_000,
  });
  await closeAlarmToast(page);
  return page.getByTestId("minutes");
}

async function addAgendaItem(page: Page, text: string) {
  await page.getByRole("button", { name: M.addAgendaItem, exact: true }).click();
  const form = page.getByRole("form", { name: M.addAgendaItem });
  await form.getByLabel(M.agendaItem, { exact: true }).fill(text);
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("agenda-item").filter({ hasText: text })).toBeVisible();
}

async function addDiscussionPoint(page: Page, agendaItem: string, text: string) {
  await page.getByRole("button", { name: M.addDiscussionPointTo(agendaItem) }).click();
  const form = page.getByRole("form", { name: M.addDiscussionPoint });
  const editor = form.getByRole("textbox", { name: M.discussionPoint, exact: true });
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type(text);
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("discussion-point").filter({ hasText: text })).toBeVisible();
}

async function addAction(
  page: Page,
  parent: string,
  action: { text: string; person?: RegExp; due?: string; status?: string },
) {
  await page.getByRole("button", { name: M.addActionTo(parent) }).click();
  const form = page.getByRole("form", { name: M.addAction });
  await form.getByLabel(M.action, { exact: true }).fill(action.text);
  if (action.person) {
    await form.getByRole("combobox", { name: M.personResponsible }).fill("Gary");
    await form.getByRole("option", { name: action.person }).first().click();
  }
  if (action.due) await form.getByLabel(M.dueDate, { exact: true }).fill(action.due);
  if (action.status) {
    await form.getByLabel(M.status, { exact: true }).selectOption({ label: action.status });
  }
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("action-item").filter({ hasText: action.text })).toBeVisible();
}

/** One follow-up under an action (ADR-0043). */
async function addFollowUp(
  page: Page,
  action: string,
  followUp: { text: string; person?: RegExp; on?: string; due?: string },
) {
  await page.getByRole("button", { name: M.addFollowUpTo(action) }).click();
  const form = page.getByRole("form", { name: M.addFollowUp });
  await form.getByLabel(M.followUp, { exact: true }).fill(followUp.text);
  if (followUp.person) {
    await form.getByRole("combobox", { name: M.assignedTo }).fill("Gary");
    await form.getByRole("option", { name: followUp.person }).first().click();
  }
  if (followUp.on) await form.getByLabel(M.followUpDate, { exact: true }).fill(followUp.on);
  if (followUp.due) await form.getByLabel(M.dueDate, { exact: true }).fill(followUp.due);
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("follow-up").filter({ hasText: followUp.text })).toBeVisible();
}

async function axeClean(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""));
}

const GARY = /^Gary Cantrall/;

test("minutes: a typed assignee survives blur, saving and an unrelated edit", async ({ page }) => {
  await newMeeting(page);
  await addAgendaItem(page, "External review");
  await page.getByRole("button", { name: M.addActionTo("External review") }).click();
  const form = page.getByRole("form", { name: M.addAction });
  await form.getByLabel(M.action, { exact: true }).fill("Ask the external reviewer");
  const person = form.getByRole("combobox", { name: M.personResponsible });
  await person.fill("External reviewer");
  await person.press("Tab");
  await expect(person).toHaveAttribute("aria-expanded", "false");
  await expect(form.locator('input[name="assigneeOther"]')).toHaveValue("External reviewer");
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  const item = page.getByTestId("action-item").filter({ hasText: "Ask the external reviewer" });
  await expect(item).toContainText("External reviewer");
  await page.reload();
  await page
    .getByRole("button", { name: M.editItem("Ask the external reviewer") })
    .first()
    .click();
  const edit = page.getByRole("form", { name: M.editItem(M.actionEntity) });
  const storedPerson = edit.getByRole("combobox", { name: M.personResponsible });
  await expect(storedPerson).toHaveValue("External reviewer");
  await storedPerson.focus();
  await storedPerson.press("Tab");
  await expect(storedPerson).toHaveAttribute("aria-expanded", "false");
  await edit.getByLabel(M.action, { exact: true }).fill("Ask the external reviewer again");
  await edit.getByRole("button", { name: messages.actions.save }).click();
  await expect(edit).toHaveCount(0);
  await page.reload();
  await expect(item).toContainText("External reviewer");
});

test("minutes: build the agenda, discussion points and actions, then reorder from the keyboard", async ({
  page,
}) => {
  test.slow();
  const minutes = await newMeeting(page);
  await expect(minutes.getByText(M.noAgenda)).toBeVisible();
  await expect(minutes.getByTestId("action-items-table")).toContainText(M.noActionItems);

  await addAgendaItem(page, "Budget");
  await addAgendaItem(page, "Risks");
  await addDiscussionPoint(page, "Budget", "Over by five percent");
  await addAction(page, "Over by five percent", {
    text: "Send the revised budget",
    person: GARY,
    due: "2020-01-15",
  });
  await addAction(page, "Risks", { text: "Update the risk log", due: "2099-12-31" });

  const budgetAction = page.getByTestId("action-item").filter({ hasText: "Send the revised" });
  await expect(budgetAction).toContainText("Gary Cantrall");
  await expect(budgetAction).toContainText(M.overdue);

  // The action table lists both, the overdue one marked.
  const rows = minutes.getByTestId("action-table-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Send the revised budget" })).toContainText(M.overdue);
  await expect(rows.filter({ hasText: "Update the risk log" })).not.toContainText(M.overdue);
  await expect(minutes.getByTestId("overdue-count")).toHaveText(M.overdueCount(1));

  // Reorder with the keyboard: focus stays on the moved item's buttons.
  const agenda = minutes.getByRole("heading", { level: 4 });
  await expect(agenda).toHaveText(["1. Budget", "2. Risks"]);
  await page.getByRole("button", { name: M.moveUp("Risks") }).focus();
  await page.keyboard.press("Enter");
  await expect(agenda).toHaveText(["1. Risks", "2. Budget"]);
  const moveDown = page.getByRole("button", { name: M.moveDown("Risks") });
  await expect(moveDown).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(agenda).toHaveText(["1. Budget", "2. Risks"]);
  await expect(page.getByRole("button", { name: M.moveUp("Risks") })).toBeFocused();
  await page.getByRole("button", { name: M.moveUp("Risks") }).press("Enter");
  await expect(agenda).toHaveText(["1. Risks", "2. Budget"]);

  // Everything was saved: a reload shows the same tree.
  await page.reload();
  await expect(agenda).toHaveText(["1. Risks", "2. Budget"]);
  await expect(page.getByTestId("discussion-point")).toHaveText(/2\.1\s*Over by five percent/);
  await expect(budgetAction).toContainText("Gary Cantrall");

  // Edit inline: rename an agenda item, then clear an action's due date.
  await page.getByRole("button", { name: M.editItem("Budget") }).click();
  const edit = page.getByRole("form", { name: M.editItem(M.agendaEntity) });
  await edit.getByLabel(M.agendaItem, { exact: true }).fill("Budget and costs");
  await edit.getByRole("button", { name: messages.actions.save }).click();
  await expect(agenda).toHaveText(["1. Risks", "2. Budget and costs"]);
  await expect(page.getByRole("button", { name: M.editItem("Budget and costs") })).toBeFocused();

  await page
    .getByRole("button", { name: M.editItem("Send the revised budget") })
    .first()
    .click();
  const editAction = page.getByRole("form", { name: M.editItem(M.actionEntity) });
  await expect(editAction.getByRole("combobox", { name: M.personResponsible })).toHaveValue(GARY);
  await editAction.getByLabel(M.dueDate, { exact: true }).fill("");
  await editAction.getByRole("button", { name: messages.actions.save }).click();
  await expect(editAction).toHaveCount(0);
  await expect(minutes.getByTestId("overdue-count")).toHaveCount(0);
  await expect(budgetAction).toContainText("Gary Cantrall");

  expect(await axeClean(page)).toEqual([]);
});

test("minutes: an action added at the foot of the table carries into the next meeting", async ({
  page,
}) => {
  test.slow();
  const stamp = Date.now();
  const text = `Circulate the recording ${stamp}`;
  const minutes = await newMeeting(page);

  // The order the minutes are written in: the agenda first, the actions last.
  const sections = minutes.locator("> *");
  await expect(sections.last()).toHaveAttribute("data-testid", "action-items-table");

  // No agenda topic is needed: the add row sits at the foot of the action table.
  const addRow = minutes.getByTestId("action-add-row");
  await addRow.getByRole("button", { name: M.addAction, exact: true }).click();
  const form = addRow.getByRole("form", { name: M.addAction });
  await form.getByLabel(M.action, { exact: true }).fill(text);
  await form.getByLabel(M.dueDate, { exact: true }).fill("2020-01-15");
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  const row = minutes.getByTestId("action-table-row").filter({ hasText: text });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(M.overdue);

  await page.reload();
  await expect(minutes.getByTestId("action-table-row").filter({ hasText: text })).toHaveCount(1);

  // Unfinished, so the project's next meeting inherits it (ADR-0043).
  const next = await newMeeting(page);
  await expect(next.getByTestId("carried-over-action").filter({ hasText: text })).toHaveCount(1);
});

test("minutes: a required text is asked for", async ({ page }) => {
  await newMeeting(page);
  await page.getByRole("button", { name: M.addAgendaItem, exact: true }).click();
  const form = page.getByRole("form", { name: M.addAgendaItem });
  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form.getByText(M.agendaItemRequired)).toBeVisible();
  await expect(form.getByRole("alert")).toContainText(messages.errors.VALIDATION);
  await form.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: M.addAgendaItem, exact: true })).toBeFocused();
});

test("minutes: a save that refreshes the page keeps another form's unsaved changes", async ({
  page,
}) => {
  await newMeeting(page);
  const header = page.getByTestId("meeting-header-form");
  await header.getByLabel(M.subject).fill("Unsaved title");
  await addAgendaItem(page, "Budget");
  // A discussion point's save refreshes the page for its formatted view.
  await addDiscussionPoint(page, "Budget", "Formatted on the server");
  await expect(page.getByTestId("discussion-point").locator(".rich-text")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: messages.feedback.unsavedChangesTitle });
  await expect(dialog).toHaveCount(0);
  await expect(header.getByLabel(M.subject)).toHaveValue("Unsaved title");

  // Leaving still asks.
  const trail = page.getByRole("navigation", { name: messages.nav.breadcrumb });
  await trail.getByRole("link", { name: M.title }).click();
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(header.getByLabel(M.subject)).toHaveValue("Unsaved title");
});

test("minutes: deleting an agenda item takes its discussion points and actions", async ({
  page,
}) => {
  const minutes = await newMeeting(page);
  await addAgendaItem(page, "Keep me");
  await addAgendaItem(page, "Drop me");
  await addDiscussionPoint(page, "Drop me", "Going away");
  await addAction(page, "Going away", { text: "Never done" });
  await addAction(page, "Keep me", { text: "Still open" });
  await expect(minutes.getByTestId("action-table-row")).toHaveCount(2);

  await page.getByRole("button", { name: M.deleteItem("Drop me") }).click();
  const dialog = page.getByRole("dialog", {
    name: messages.confirmDelete.title(M.agendaEntity, "Drop me"),
  });
  await expect(dialog).toContainText(M.deleteAgendaBody);
  await dialog.getByRole("button", { name: messages.actions.delete }).click();
  await expect(dialog).toHaveCount(0);

  await expect(minutes.getByTestId("agenda-item")).toHaveCount(1);
  await expect(minutes.getByTestId("discussion-point")).toHaveCount(0);
  await expect(minutes.getByTestId("action-table-row")).toHaveText([/Still open/]);
  await page.reload();
  await expect(minutes.getByTestId("agenda-item")).toHaveText([/Keep me/]);
  await expect(minutes.getByText("Never done")).toHaveCount(0);
});

test("minutes: an edit from a stale page conflicts and reloads", async ({ page }) => {
  await newMeeting(page);
  await addAgendaItem(page, "Original");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByRole("textbox", { name: M.objective, exact: true })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: M.editItem("Original") }).click();
  const mine = page.getByRole("form", { name: M.editItem(M.agendaEntity) });
  await mine.getByLabel(M.agendaItem, { exact: true }).fill("Mine");
  await mine.getByRole("button", { name: messages.actions.save }).click();
  await expect(mine).toHaveCount(0);

  await other.getByRole("button", { name: M.editItem("Original") }).click();
  const theirs = other.getByRole("form", { name: M.editItem(M.agendaEntity) });
  await theirs.getByLabel(M.agendaItem, { exact: true }).fill("Theirs");
  await theirs.getByRole("button", { name: messages.actions.save }).click();
  await expect(theirs.getByRole("alert")).toContainText(messages.errors.CONFLICT);
  await theirs.getByRole("button", { name: M.reload }).click();
  await expect(theirs).toHaveCount(0);
  await expect(other.getByTestId("agenda-item")).toHaveText([/Mine/]);
  await other.close();
});

test("print: the printed minutes show the header, the people and the minutes", async ({ page }) => {
  const title = `E2E minutes ${Date.now()}`;
  await newMeeting(page);
  const header = page.getByTestId("meeting-header-form");
  await header.getByLabel(M.subject).fill(title);
  await header.getByLabel(M.startDate).fill("2026-10-20");
  await header.getByLabel(M.location).fill("Board room");
  await page.getByTestId("meeting-save").click();
  // The page heading is rendered on the server: it follows the save's refresh, not the click.
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({
    timeout: 15_000,
  });

  const panel = page.getByTestId("participants-panel");
  await panel
    .getByRole("group", { name: GARY })
    .getByRole("radio", { name: M.attendance.attended, exact: true })
    .check();
  await panel
    .getByRole("group", { name: /^Test2Firstname/ })
    .getByRole("radio", { name: M.attendance.apology, exact: true })
    .check();
  await page.getByTestId("participants-save").click();
  await expect(page.getByTestId("participants-save")).toBeDisabled();

  await addAgendaItem(page, "Budget");
  await addDiscussionPoint(page, "Budget", "Over by five percent");
  await addAction(page, "Over by five percent", {
    text: "Send the revised budget",
    person: GARY,
    due: "2026-11-02",
  });

  await page.getByTestId("minutes-print-link").click();
  await page.waitForURL(/\/projects\/2\/meetings\/\d+\/print$/);
  const printed = page.getByTestId("printed-minutes");
  await expect(printed.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(printed).toContainText("Board room");
  await expect(page.getByTestId("print-present")).toContainText(
    "Gary Cantrall - Software Engineer, Organization and efficiency",
  );
  await expect(page.getByTestId("print-apologies")).toContainText("Test2Firstname");
  await expect(page.getByTestId("print-agenda-item")).toHaveText([/1\.\s*Budget/]);
  await expect(page.getByTestId("print-discussion-point")).toContainText("Over by five percent");
  const row = page.getByTestId("print-actions").getByRole("row").nth(1);
  await expect(row.getByRole("cell")).toHaveText([
    "Send the revised budget",
    "Gary Cantrall",
    "2026-11-02",
    M.actionStatus["in-progress"],
  ]);

  // No app chrome: no project navigation, no header bar.
  await expect(page.getByRole("navigation", { name: messages.projects.sectionsNav })).toHaveCount(
    0,
  );
  await expect(page.getByRole("banner")).toHaveCount(0);
  expect(await axeClean(page)).toEqual([]);

  // Print minutes opens the print dialog (stubbed here) and leaves the page as it is.
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "true");
  });
  await page.getByTestId("print-minutes").click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "true");

  await page.getByRole("link", { name: M.backToMeeting }).click();
  await page.waitForURL(/\/projects\/2\/meetings\/\d+$/);
});

test("print: a meeting of another project is not found", async ({ page }) => {
  await page.goto("/projects/2/meetings/2/print");
  await expect(page.getByRole("heading", { name: messages.app.notFoundTitle })).toBeVisible();
  await expect(page.getByTestId("printed-minutes")).toHaveCount(0);
});

test("follow-ups: an action takes many, each with its person and dates (ADR-0043)", async ({
  page,
}) => {
  const minutes = await newMeeting(page);
  await addAgendaItem(page, "Budget");
  await addAction(page, "Budget", { text: "Send the revised budget" });

  await addFollowUp(page, "Send the revised budget", {
    text: "Chased the finance team",
    person: GARY,
    on: "2026-10-18",
    due: "2026-10-20",
  });
  await addFollowUp(page, "Send the revised budget", { text: "Still waiting" });

  const action = page.getByTestId("action-item").filter({ hasText: "Send the revised" });
  const followUps = action.getByTestId("follow-up");
  await expect(followUps).toHaveCount(2);
  await expect(followUps.first()).toContainText("Chased the finance team");
  await expect(followUps.first()).toContainText("Gary Cantrall");
  await expect(followUps.first()).toContainText("2026-10-20");

  // Newest goes last; moving one up reorders them and keeps focus on the button.
  await followUps
    .nth(1)
    .getByRole("button", { name: M.moveUp("Still waiting") })
    .click();
  await expect(followUps.first()).toContainText("Still waiting", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: M.moveDown("Still waiting") })).toBeFocused();

  // A follow-up carries no status of its own: the action owns the one status.
  await expect(followUps.first().getByTestId("action-status")).toHaveCount(0);

  // Deleting the action takes its follow-ups with it.
  await action.getByRole("button", { name: M.deleteItem("Send the revised budget") }).click();
  await page.getByRole("button", { name: messages.actions.delete, exact: true }).last().click();
  await expect(page.getByTestId("action-item")).toHaveCount(0);
  await expect(minutes.getByTestId("follow-up")).toHaveCount(0);
});

test("status: completing an action takes it off the open list (ADR-0043)", async ({ page }) => {
  test.slow();
  const minutes = await newMeeting(page);
  await addAgendaItem(page, "Budget");
  await addAction(page, "Budget", { text: "Send the revised budget", due: "2099-12-31" });
  await addAction(page, "Budget", { text: "Book the room", status: M.actionStatus["on-hold"] });

  // On hold still counts as open; only completed drops out.
  await expect(minutes.getByTestId("open-count")).toHaveText(M.openCount(2));

  const action = page.getByTestId("action-item").filter({ hasText: "Send the revised" });
  await action
    .getByLabel(M.setStatusOf("Send the revised budget"))
    .selectOption(M.actionStatus.completed);
  await expect(minutes.getByTestId("open-count")).toHaveText(M.openCount(1));

  // It survives a reload, and the action is still there to re-open.
  await page.reload();
  await expect(
    page
      .getByTestId("action-item")
      .filter({ hasText: "Send the revised" })
      .getByLabel(M.setStatusOf("Send the revised budget")),
  ).toHaveValue("completed");

  // The tick writes the same status, so one click marks a thing done mid-meeting.
  const room = page.getByTestId("action-item").filter({ hasText: "Book the room" });
  const roomDone = room.getByLabel(M.markActionDone("Book the room"));
  await roomDone.click();
  await expect(roomDone).toBeChecked();
  await expect(room.getByLabel(M.setStatusOf("Book the room"))).toHaveValue("completed");
  await expect(minutes.getByTestId("open-count")).toHaveText(M.openCount(0));

  await roomDone.click();
  await expect(roomDone).not.toBeChecked();
  await expect(room.getByLabel(M.setStatusOf("Book the room"))).toHaveValue("in-progress");
  await expect(minutes.getByTestId("open-count")).toHaveText(M.openCount(1));
});

test("on hold: the reason is asked for before the status is written (ADR-0044)", async ({
  page,
}) => {
  const minutes = await newMeeting(page);
  await addAgendaItem(page, "Budget");
  await addAction(page, "Budget", { text: "Order the licences" });

  const action = page.getByTestId("action-item").filter({ hasText: "Order the licences" });
  const picker = action.getByLabel(M.setStatusOf("Order the licences"));

  // Picking the hold opens the dialog and writes nothing yet, so cancelling it
  // leaves the select on the status the row still has.
  await picker.selectOption(M.actionStatus["on-hold"]);
  await expect(page.getByTestId("on-hold-reason")).toBeVisible();
  await page.getByRole("button", { name: messages.actions.cancel }).last().click();
  await expect(page.getByTestId("on-hold-reason")).toHaveCount(0);
  await expect(picker).toHaveValue("in-progress");

  // Answering it writes the status and the reason together.
  await picker.selectOption(M.actionStatus["on-hold"]);
  await expect(page.getByTestId("on-hold-reason")).toBeVisible();
  await page.getByTestId("on-hold-reason").fill("Waiting on the supplier");
  await page.getByTestId("hold-with-reason").click();
  await expect(action.getByTestId("on-hold-reason-note")).toContainText("Waiting on the supplier");
  // On hold still counts as open (ADR-0043).
  await expect(minutes.getByTestId("open-count")).toHaveText(M.openCount(1));

  // It survives a reload, and completing the action clears it: only a hold
  // carries a reason (CK_MeetingActionItem_OnHoldReason).
  await page.reload();
  const reloaded = page.getByTestId("action-item").filter({ hasText: "Order the licences" });
  await expect(reloaded.getByTestId("on-hold-reason-note")).toContainText(
    "Waiting on the supplier",
  );
  await reloaded
    .getByLabel(M.setStatusOf("Order the licences"))
    .selectOption(M.actionStatus.completed);
  await expect(reloaded.getByTestId("on-hold-reason-note")).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .getByTestId("action-item")
      .filter({ hasText: "Order the licences" })
      .getByTestId("on-hold-reason-note"),
  ).toHaveCount(0);
});

test("carry-over: an unfinished action follows into the project's later meetings (ADR-0043)", async ({
  page,
}) => {
  // Two meetings, each with its own header save, before the carry-over is even checked.
  test.slow();
  const stamp = Date.now();
  const earlier = `E2E carry source ${stamp}`;

  await newMeeting(page);
  const header = page.getByTestId("meeting-header-form");
  await header.getByLabel(M.subject).fill(earlier);
  await header.getByLabel(M.startDate).fill("2026-10-01");
  await page.getByTestId("meeting-save").click();
  // The page heading is rendered on the server: it follows the save's refresh, not the click.
  await expect(page.getByRole("heading", { name: earlier, level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await addAgendaItem(page, "Budget");
  await addAction(page, "Budget", { text: `Sign off the scope ${stamp}`, due: "2020-01-15" });
  const earlierUrl = page.url();

  // A later meeting of the same project inherits it, marked overdue.
  const minutes = await newMeeting(page);
  const laterHeader = page.getByTestId("meeting-header-form");
  await laterHeader.getByLabel(M.subject).fill(`E2E carry target ${stamp}`);
  await laterHeader.getByLabel(M.startDate).fill("2026-10-15");
  await page.getByTestId("meeting-save").click();
  await page.reload();

  const carried = minutes
    .getByTestId("carried-over-action")
    .filter({ hasText: `Sign off the scope ${stamp}` });
  await expect(carried).toHaveCount(1);
  await expect(carried).toContainText(M.overdue);
  await expect(carried).toContainText(M.carriedFrom(earlier));

  // It is not one of this meeting's own actions, and it is not in its table.
  await expect(minutes.getByTestId("action-item")).toHaveCount(0);
  await expect(minutes.getByTestId("action-items-table")).toContainText(M.noActionItems);

  // Completing it here clears it from this meeting and from the one that raised it.
  await carried
    .getByLabel(M.setStatusOf(`Sign off the scope ${stamp}`))
    .selectOption(M.actionStatus.completed);
  await expect(
    minutes.getByTestId("carried-over-action").filter({ hasText: `Sign off the scope ${stamp}` }),
  ).toHaveCount(0, { timeout: 15_000 });

  // The table at the foot lists every action, finished or not, so in the meeting that raised it
  // the action is still there — now with nothing left open.
  await page.goto(earlierUrl);
  const raised = page.getByTestId("action-items-table");
  await expect(raised).toContainText(M.openCount(0), { timeout: 15_000 });
  await expect(raised.getByLabel(M.setStatusOf(`Sign off the scope ${stamp}`))).toHaveValue(
    "completed",
  );
});

test("layout: present and apologies sit under the Location field, not in a side column", async ({
  page,
}) => {
  await page.goto("/projects/2/meetings/1");
  const header = page.getByTestId("meeting-header-form");
  await expect(header.getByLabel(M.location)).toBeVisible();
  const panel = page.getByTestId("participants-panel");
  await expect(panel).toBeVisible();

  // Location is the last field of the header form, and the panel follows the form.
  const order = await page.evaluate(() => {
    const location = document.querySelector<HTMLElement>('[name="location"]');
    const participants = document.querySelector<HTMLElement>('[data-testid="participants-panel"]');
    if (!location || !participants) return null;
    const relation = location.compareDocumentPosition(participants);
    return {
      panelFollowsLocation: Boolean(relation & Node.DOCUMENT_POSITION_FOLLOWING),
      panelInsideForm: Boolean(location.closest("form")?.contains(participants)),
    };
  });
  expect(order).toEqual({ panelFollowsLocation: true, panelInsideForm: false });
  expect(await axeClean(page)).toEqual([]);
});

test("layout: the date and times share a row, and the summary sits under the agenda", async ({
  page,
}) => {
  await page.goto("/projects/2/meetings/1");
  const header = page.getByTestId("meeting-header-form");
  const notes = page.getByTestId("meeting-notes-form");
  await expect(notes.getByRole("textbox", { name: M.objective, exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(header.getByRole("textbox", { name: M.objective, exact: true })).toHaveCount(0);
  await expect(notes.getByLabel(M.subject)).toHaveCount(0);

  const layout = await page.evaluate(() => {
    const top = (name: string) =>
      document.querySelector<HTMLElement>(`[name="${name}"]`)?.getBoundingClientRect().top;
    const notesForm = document.querySelector('[data-testid="meeting-notes-form"]');
    const agenda = document.querySelector('section[aria-labelledby="agenda-heading"]');
    const actions = document.querySelector('[data-testid="action-items-table"]');
    if (!notesForm || !agenda || !actions) return null;
    return {
      oneRow: top("startDate") === top("startTime") && top("startTime") === top("endTime"),
      afterAgenda: Boolean(
        agenda.compareDocumentPosition(notesForm) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
      beforeActions: Boolean(
        notesForm.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    };
  });
  expect(layout).toEqual({ oneRow: true, afterAgenda: true, beforeActions: true });
});

test("minutes: either Save saves the whole meeting, and a missing title is named at the summary", async ({
  page,
}) => {
  await newMeeting(page);
  const header = page.getByTestId("meeting-header-form");
  const notes = page.getByTestId("meeting-notes-form");
  const objective = notes.getByRole("textbox", { name: M.objective, exact: true });

  // A new meeting has no title yet: the summary's Save names the field at the top.
  await objective.fill("Agree the budget");
  await notes.getByTestId("meeting-notes-save").click();
  await expect(notes.getByRole("alert")).toContainText(`${M.subject}: ${M.titleRequired}`);
  await expect(header.getByText(M.titleRequired)).toBeVisible();

  const title = `E2E summary ${Date.now()}`;
  await header.getByLabel(M.subject).fill(title);
  await notes.getByTestId("meeting-notes-save").click();
  // The page heading is rendered on the server: it follows the save's refresh, not the click.
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await expect(objective).toHaveText("Agree the budget");

  await header.getByLabel(M.subject).fill(`${title} v2`);
  await header.getByLabel(M.location).fill("Board room");
  await objective.fill("Agree the revised budget");
  await header.getByTestId("meeting-save").click();
  await expect(page.getByRole("heading", { name: `${title} v2`, level: 1 })).toBeVisible({
    timeout: 15_000,
  });

  await page.reload();
  await expect(header.getByLabel(M.subject)).toHaveValue(`${title} v2`);
  await expect(header.getByLabel(M.location)).toHaveValue("Board room");
  await expect(objective).toHaveText("Agree the revised budget", { timeout: 15_000 });
});

test("minutes: a discussion point logged as a decision links to its decision-log entry", async ({
  page,
}) => {
  test.slow();
  const minutes = await newMeeting(page);
  const text = `Use the new vendor ${Date.now()}`;
  await addAgendaItem(page, "Suppliers");
  await addDiscussionPoint(page, "Suppliers", text);

  const point = minutes.getByTestId("discussion-point").filter({ hasText: text });
  await point.getByRole("button", { name: /as a decision$/ }).click();

  const link = point.getByTestId("point-decision");
  await expect(link).toHaveText(/^DEC-\d+$/);
  await expect(point.getByRole("button", { name: /as a decision$/ })).toHaveCount(0);

  await page.reload();
  await expect(link).toHaveText(/^DEC-\d+$/);
  await link.click();
  await page.waitForURL(/\/projects\/2\/decisions/);
  await expect(page.getByText(text).first()).toBeVisible();
});

test("minutes: a discussion point logged as an assumption links to its register entry", async ({
  page,
}) => {
  test.slow();
  const minutes = await newMeeting(page);
  const text = `Supplier holds prices ${Date.now()}`;
  await addAgendaItem(page, "Pricing");
  await addDiscussionPoint(page, "Pricing", text);

  const point = minutes.getByTestId("discussion-point").filter({ hasText: text });
  await point.getByTestId("point-log-assumption").click();

  const link = point.getByTestId("point-assumption");
  await expect(link).toBeVisible();
  await expect(point.getByTestId("point-log-assumption")).toHaveCount(0);

  await page.reload();
  await expect(link).toBeVisible();
  await link.click();
  await page.waitForURL(/\/projects\/2\/assumptions-constraints\?id=\d+/);
  await expect(page.getByText(text).first()).toBeVisible();
});

test("minutes: an action is logged in each log ticked under Log in, its chip opening the record", async ({
  page,
}) => {
  test.slow();
  const minutes = await newMeeting(page);
  const text = `Order the badges ${Date.now()}`;
  await addAgendaItem(page, "Logistics");
  await addAction(page, "Logistics", { text });

  const row = () => minutes.getByTestId("action-table-row").filter({ hasText: text });
  await row()
    .getByRole("button", { name: /^Logs for / })
    .click();
  const decision = row().getByRole("checkbox", { name: "Decision log" });
  const risk = row().getByRole("checkbox", { name: "Risks & issues" });
  await decision.click();
  await expect(decision).toBeChecked();
  await risk.click();
  await expect(risk).toBeChecked();
  await expect(row().getByTestId("action-log-chip")).toHaveCount(2);
  await risk.click();
  await expect(risk).not.toBeChecked();
  await expect(row().getByTestId("action-log-chip")).toHaveText(["Decision log"]);

  await page.reload();
  const chip = row().getByTestId("action-log-chip");
  await expect(chip).toHaveText("Decision log");
  await expect(chip).toHaveAttribute("href", /\/projects\/2\/decisions\?id=\d+$/);
  await chip.click();
  await page.waitForURL(/\/projects\/2\/decisions\?id=\d+/);
  await expect(page.getByText(text).first()).toBeVisible();
});

test("minutes: a section is renamed and a box added, both kept and printed", async ({ page }) => {
  test.slow();
  const minutes = await newMeeting(page);
  const meetingUrl = page.url();

  await minutes.getByTestId("rename-Agenda").dblclick();
  const rename = minutes.getByTestId("section-form");
  await rename.getByLabel(M.sectionTitle, { exact: true }).fill("Topics");
  await rename.getByRole("button", { name: messages.actions.save }).click();
  await expect(rename).toHaveCount(0);
  await expect(minutes.locator("#agenda-heading")).toHaveText("Topics");

  await minutes.getByTestId("add-section").click();
  const add = minutes.getByTestId("section-form");
  await add.getByLabel(M.sectionTitle, { exact: true }).fill("Risks raised");
  await add.getByLabel(M.sectionBody, { exact: true }).fill("Supplier may be late");
  await add.getByRole("button", { name: messages.actions.save }).click();
  await expect(add).toHaveCount(0);
  await expect(minutes.getByTestId("custom-section")).toContainText("Supplier may be late");

  await page.reload();
  await expect(minutes.locator("#agenda-heading")).toHaveText("Topics");
  await expect(minutes.getByTestId("custom-section")).toHaveCount(1);

  await page.goto(`${meetingUrl}/print`);
  await expect(page.getByRole("heading", { name: "Topics", exact: true })).toBeVisible();
  await expect(page.getByTestId("print-custom-section")).toContainText("Supplier may be late");
});

test("gantt minutes: an action pointed at a task is listed in that task's details, opening the meeting", async ({
  page,
}) => {
  test.slow();
  await page.goto("/projects/2/deliverables/gantt?view=gantt");
  await expect(page.getByTestId("gantt-board")).toBeVisible({ timeout: 15_000 });
  const card = page.locator("[data-gantt-handle], button[data-gantt-item]").first();
  await card.click();
  const taskName = await page.getByTestId("wbs-details-name").inputValue();
  expect(taskName).not.toBe("");

  const minutes = await newMeeting(page);
  const meetingUrl = page.url();
  const text = `Check the task ${Date.now()}`;
  await addAgendaItem(page, "Plan");
  await addAction(page, "Plan", { text });
  const row = minutes.getByTestId("action-table-row").filter({ hasText: text });
  await row.getByRole("button", { name: /^Tasks for / }).click();
  await row.getByRole("searchbox").fill(taskName);
  const option = row
    .getByRole("dialog", { name: /^Tasks for / })
    .getByRole("checkbox")
    .first();
  await option.click();
  await expect(option).toBeChecked();
  await expect(row.getByTestId("action-task-chip")).toHaveCount(1);

  await page.goto("/projects/2/deliverables/gantt?view=gantt");
  await expect(page.getByTestId("gantt-board")).toBeVisible({ timeout: 15_000 });
  await page.locator("[data-gantt-handle], button[data-gantt-item]").first().click();
  const list = page.getByTestId("wbs-details-meeting-actions");
  await expect(list.getByRole("link", { name: text })).toBeVisible();
  await list.getByRole("link", { name: text }).click();
  await page.waitForURL(meetingUrl);
});

test("minutes: a checklist is ticked in place and stays ticked through a save and a reload", async ({
  page,
}) => {
  test.slow();
  await newMeeting(page);
  await addAgendaItem(page, "Handover");

  await page.getByRole("button", { name: M.addDiscussionPointTo("Handover") }).click();
  const form = page.getByRole("form", { name: M.addDiscussionPoint });
  const editor = form.getByRole("textbox", { name: M.discussionPoint, exact: true });
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();

  // The one strip at the top serves whichever box was last worked in.
  const strip = page.getByTestId("shared-toolbar");
  await strip.getByRole("button", { name: messages.richText.checklist }).click();
  await page.keyboard.type("Send the pack");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Book the room");

  const boxes = editor.locator("[data-checkbox]");
  await expect(boxes).toHaveCount(2);

  // One is ticked with the mouse, the other from the keyboard.
  await boxes.first().click();
  await expect(boxes.first()).toHaveAttribute("aria-checked", "true");
  await boxes.nth(1).focus();
  await page.keyboard.press(" ");
  await expect(boxes.nth(1)).toHaveAttribute("aria-checked", "true");
  await boxes.nth(1).click();
  await expect(boxes.nth(1)).toHaveAttribute("aria-checked", "false");

  await form.getByRole("button", { name: messages.actions.save }).click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  // The ticked view is rendered on the server: it replaces the plain-text fallback only once
  // the refresh the save asked for has come back.
  const saved = () => page.getByTestId("discussion-point").filter({ hasText: "Send the pack" });
  await expect(saved().locator('li[data-checked="true"]')).toHaveText(/Send the pack/, {
    timeout: 15_000,
  });
  await expect(saved().locator('li[data-checked="false"]')).toHaveText(/Book the room/);

  // The sanitiser keeps the tick, so it is still there on a fresh read.
  await page.reload();
  await expect(saved().locator('li[data-checked="true"]')).toHaveText(/Send the pack/, {
    timeout: 15_000,
  });
  await expect(saved().locator('li[data-checked="false"]')).toHaveText(/Book the room/);
  expect(await axeClean(page)).toEqual([]);
});
