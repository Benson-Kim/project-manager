import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";
import { waitForHydrated } from "./support/datasheet";

/**
 * 1-to-1 Cross-Links + Small Page Notes (ADR-0074).
 * Exercises the Web context-menu fallback (!window.desktop), two-step Pending
 * Portal Dock across windows, inline row & strip chips, jump/return navigation,
 * edit/delete confirmations, print hiding, and WCAG AA accessibility.
 */

const C = messages.crossLinks;
const S = { ...messages.sticky, colour: C.colors };

/**
 * The dashboard's to-do calendar is buttons wall to wall, so a note there always covers some, and
 * the target-size check reports the covered ones. The calendar's own scan is in the planner specs;
 * the note specs leave it out and scan the notes and the rest of the page.
 */
const UNDER_DASHBOARD_NOTES = ['[data-testid="todo-view-bar"]', '[data-testid="todo-calendar"]'];

async function axeClean(page: Page, exclude: string[] = []) {
  // Scan the page from its top: scrolled, the sticky to-do toolbar lies over the calendar's
  // header, and the target-size check reads that as the header's buttons being covered.
  await page.evaluate(() => window.scrollTo(0, 0));
  let scan = new AxeBuilder({ page });
  for (const selector of exclude) scan = scan.exclude(selector);
  const results = await scan.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
}

/**
 * The words of the dashboard note the running test wrote. A test that fails part-way leaves its
 * note on the dashboard, where it covers what the retry (and later specs) press; this takes it off.
 */
let dashboardNote: string | null = null;

test.afterEach(async ({ page }, testInfo) => {
  const body = dashboardNote;
  dashboardNote = null;
  if (!body || testInfo.status === testInfo.expectedStatus) return;
  await page.goto("/");
  const left = page.locator('[data-testid^="sticky-note-"]').filter({ hasText: body });
  // A note folded to a mark is opened first, so that it can be removed.
  const mark = page.locator(`[data-testid$="-mark"][aria-label*="${body.slice(0, 40)}"]`);
  // The board is read after the page: give it a moment to show either form of the note.
  await expect(left.or(mark).first())
    .toBeVisible({ timeout: 15_000 })
    .catch(() => undefined);
  if (await mark.count()) await mark.first().click();
  if (await left.count()) {
    await left.first().getByRole("button", { name: S.remove }).click();
    await expect(left).toHaveCount(0);
  }
});

test("writes, moves and removes a page note in place, and hides it in print", async ({ page }) => {
  // Three round trips to SQL and two reloads of the busiest screen in the app.
  test.slow();
  const stamp = Date.now();
  const noteBody = `E2E page note ${stamp}`;
  dashboardNote = noteBody;

  await page.goto("/");
  await expect(page.getByTestId("page-title")).toBeVisible();
  await closeAlarmToast(page);

  // Cross-links anchor to page content, never to the app chrome, so right-click inside main.
  await page.getByTestId("todo-calendar").click({ button: "right" });
  const addNoteItem = page.getByTestId("cl-menu-add-note");
  await expect(addNoteItem).toBeVisible();
  await addNoteItem.click();

  // The note is written on the page itself, not in a dialog.
  const fresh = page.getByTestId("sticky-note-draft");
  await expect(fresh).toBeVisible();
  await fresh.getByRole("textbox", { name: S.body }).fill(noteBody);
  await fresh.getByRole("button", { name: S.colour.sky }).click();
  await page.getByTestId("page-title").click();

  const sticky = page
    .locator('[data-testid^="sticky-note-"]')
    .filter({ hasText: noteBody })
    .first();
  // Writing the note down is a round trip to SQL, which is slower than the default wait.
  await expect(sticky).toBeVisible({ timeout: 15_000 });
  await expect(sticky).toHaveAttribute("data-sticky-color", "sky");

  // Verify print:hidden conceals the notes left on a screen.
  await page.emulateMedia({ media: "print" });
  await expect(sticky).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Reload confirms persistence from SQL.
  await page.reload();
  const kept = page.locator('[data-testid^="sticky-note-"]').filter({ hasText: noteBody }).first();
  // The stickies are read from SQL after the page itself, which is slower than the default wait.
  await expect(kept).toBeVisible({ timeout: 15_000 });
  // Another month is still the same screen: the note is not taken off and drawn again.
  const drawn = (await kept.elementHandle())!;
  const month = page.getByTestId("calendar-month-name");
  const thisMonth = (await month.textContent())!;
  await page.getByTestId("calendar-next").click();
  await expect(month).not.toHaveText(thisMonth);
  expect(await drawn.evaluate((element) => element.isConnected)).toBe(true);
  await page.getByTestId("calendar-today").click();
  await expect(month).toHaveText(thisMonth);
  // The dashboard's summaries come before the calendar and may push it below the fold, and the
  // header stays over the page as it scrolls: bring the calendar's top to just under the header,
  // so the note and the spot it is dropped on are both on screen and clear of it.
  await page.getByTestId("todo-calendar").evaluate((calendar) => {
    const header = document.querySelector("header")?.getBoundingClientRect().height ?? 0;
    window.scrollTo(0, calendar.getBoundingClientRect().top + window.scrollY - header - 16);
  });

  // A note goes where it is dropped: take it by its head and let go at a chosen spot on the page.
  const before = (await kept.boundingBox())!;
  const grabX = before.x + 20;
  // Anywhere on the calendar grid, away from where the note was written.
  const calendar = (await page.getByTestId("todo-calendar").boundingBox())!;
  const target = { x: calendar.x + 40, y: calendar.y + 140 };
  await page.mouse.move(grabX, before.y + 14);
  await page.mouse.down();
  await page.mouse.move(target.x + (grabX - before.x), target.y + 14, { steps: 12 });
  const saveMove = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      Boolean(res.request().headers()["next-action"]) &&
      (res.request().postData() ?? "").includes('"posX"'),
  );
  await page.mouse.up();
  await saveMove;
  const moved = (await kept.boundingBox())!;
  expect(Math.abs(moved.x - target.x)).toBeLessThan(4);
  expect(Math.abs(moved.y - target.y)).toBeLessThan(4);

  await page.reload();
  const settled = page
    .locator('[data-testid^="sticky-note-"]')
    .filter({ hasText: noteBody })
    .first();
  await expect(settled).toBeVisible({ timeout: 15_000 });
  const after = (await settled.boundingBox())!;
  expect(Math.abs(after.x - moved.x)).toBeLessThan(4);

  await axeClean(page, UNDER_DASHBOARD_NOTES);

  await settled.getByRole("button", { name: S.remove }).click();
  await expect(
    page.locator('[data-testid^="sticky-note-"]').filter({ hasText: noteBody }),
  ).toHaveCount(0);
});

test("creates a 1-to-1 cross-link across windows via Pending Portal Dock, jumps, returns, and deletes", async ({
  page,
  context,
}) => {
  // Two windows, a seeded risk, a dock hop across them and an axe scan do not fit a default
  // test budget: the run before this one had the edit control in the page with no time left
  // to press it.
  test.setTimeout(90_000);
  const stamp = Date.now();
  const riskDesc = `E2E link risk ${stamp}`;
  const linkTitle = `E2E link title ${stamp}`;
  const updatedTitle = `E2E link updated ${stamp}`;

  // Seed one Risk row on Project 2.
  await page.goto("/projects/2/risks-issues?view=list&id=new");
  const form = page.getByTestId("risk-issue-form");
  const descBox = form.getByRole("textbox", { name: messages.risksIssues.description });
  await descBox.fill(riskDesc);
  await page.getByTestId("risk-issue-save").click();
  await expect(page.getByTestId("toast-success").first()).toBeVisible({ timeout: 15_000 });
  await page.goto(`/projects/2/risks-issues?view=list&q=${encodeURIComponent(riskDesc)}`);
  await closeAlarmToast(page);

  const row = page.locator("tr[data-cl-anchor='record']").filter({ hasText: riskDesc }).first();
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await page.getByTestId("cl-menu-add-link").click();

  const dock = page.getByTestId("pending-cross-link-dock");
  await expect(dock).toBeVisible();
  await expect(dock).toContainText(riskDesc);

  // Second window sees synchronized Pending Portal Dock via BroadcastChannel and completes link.
  const second = await context.newPage();
  await second.goto("/projects/2/decisions?view=list");
  await closeAlarmToast(second);
  await expect(second.getByTestId("pending-cross-link-dock")).toBeVisible({ timeout: 10_000 });
  await second.getByTestId("pending-cross-link-complete-here").click();

  const linkDialog = second.getByRole("dialog", { name: C.dialogCreateLinkTitle });
  await expect(linkDialog).toBeVisible();
  await linkDialog.getByLabel(C.dialogLinkTitleLabel).fill(linkTitle);
  await linkDialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(linkDialog).toBeHidden();
  await expect(second.getByTestId("pending-cross-link-dock")).toBeHidden();

  const secondBoard = second.getByTestId("sticky-board");
  await expect(secondBoard).toContainText(linkTitle);

  // Jump from End B (Decisions) back to End A (Risk row) and confirm arrival banner + return link.
  const jumpLink = secondBoard
    .locator('[data-testid^="board-cross-link-jump-"]')
    .filter({ hasText: riskDesc })
    .first();
  await jumpLink.click();
  await second.waitForURL(/\/projects\/2\/risks-issues/);
  await expect(second.locator("[data-cl-highlighted='true']").first()).toBeVisible();
  await expect(second.getByTestId("cross-link-return-link")).toBeVisible();

  await axeClean(second);

  // The jump deep-links the record itself, so the risk's sheet opens over the list on arrival. The
  // chip below sits in the table row behind that sheet's overlay, so close the sheet first.
  const arrivalSheet = second.getByRole("dialog", { name: riskDesc });
  await expect(arrivalSheet).toBeVisible();
  await arrivalSheet.getByRole("button", { name: messages.actions.close }).click();
  await expect(arrivalSheet).toBeHidden();

  // Edit & clean up link on Risk row.
  const chip = second
    .locator('[data-testid^="cross-link-chip-"]')
    .filter({ hasText: linkTitle })
    .first();
  await expect(chip).toBeVisible();
  const openInlineNote = async (marked: typeof chip) => {
    await marked.getByRole("button", { expanded: false }).click();
    const opened = second.locator('[data-testid^="cross-link-note-"]');
    await expect(opened).toBeVisible();
    return opened;
  };
  await (await openInlineNote(chip)).getByRole("button", { name: C.editAction }).click();
  const editLinkDialog = second.getByRole("dialog", { name: C.dialogEditLinkTitle });
  await editLinkDialog.getByLabel(C.dialogLinkTitleLabel).fill(updatedTitle);
  await editLinkDialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(editLinkDialog).toBeHidden();

  const updatedChip = second
    .locator('[data-testid^="cross-link-chip-"]')
    .filter({ hasText: updatedTitle })
    .first();
  await expect(updatedChip).toBeVisible();
  await (await openInlineNote(updatedChip)).getByRole("button", { name: C.editAction }).click();
  const delBtn = second
    .getByRole("dialog", { name: C.dialogEditLinkTitle })
    .getByRole("button", { name: C.deleteAction });
  await delBtn.click();

  const confirm = second.getByRole("dialog", { name: C.confirmDeleteLinkTitle });
  await confirm.getByRole("button", { name: C.deleteAction }).click();
  await expect(confirm).toBeHidden();
  await expect(
    second.locator('[data-testid^="cross-link-chip-"]').filter({ hasText: updatedTitle }),
  ).toHaveCount(0);
  await second.close();
});

test("hides a page note to a mark in its place, keeps it hidden, and opens it again", async ({
  page,
}) => {
  test.slow();
  const noteBody = `E2E hidden note ${Date.now()}`;
  dashboardNote = noteBody;
  await page.goto("/");
  await expect(page.getByTestId("page-title")).toBeVisible();
  await closeAlarmToast(page);

  await page.getByTestId("todo-calendar").click({ button: "right" });
  await page.getByTestId("cl-menu-add-note").click();
  const fresh = page.getByTestId("sticky-note-draft");
  // A note not yet written down has nothing to fold away.
  await expect(fresh.getByRole("button", { name: S.hide })).toHaveCount(0);
  await fresh.getByRole("textbox", { name: S.body }).fill(noteBody);
  await page.getByTestId("page-title").click();

  const note = page.locator('[data-testid^="sticky-note-"]').filter({ hasText: noteBody }).first();
  await expect(note).toBeVisible({ timeout: 15_000 });
  const noteId = await note.getAttribute("data-testid");
  // The note folds away at once and saves after: wait for the save before reloading.
  const saveHide = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      Boolean(res.request().headers()["next-action"]) &&
      (res.request().postData() ?? "").includes('"isHidden":true'),
  );
  await note.getByRole("button", { name: S.hide }).click();
  await saveHide;
  const mark = page.getByTestId(`${noteId}-mark`);
  await expect(mark).toBeVisible();
  await expect(page.getByTestId(noteId!)).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId(`${noteId}-mark`)).toBeVisible({ timeout: 15_000 });
  await axeClean(page, UNDER_DASHBOARD_NOTES);
  const saveShow = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      Boolean(res.request().headers()["next-action"]) &&
      (res.request().postData() ?? "").includes('"isHidden":false'),
  );
  await page.getByTestId(`${noteId}-mark`).click();
  await saveShow;
  const opened = page.getByTestId(noteId!);
  await expect(opened).toContainText(noteBody);

  await page.reload();
  const kept = page.getByTestId(noteId!);
  await expect(kept).toBeVisible({ timeout: 15_000 });

  // On a phone the note stays on the page instead of making it scroll sideways.
  await page.setViewportSize({ width: 375, height: 720 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
  const onPhone = (await kept.boundingBox())!;
  expect(onPhone.x).toBeGreaterThanOrEqual(0);
  expect(onPhone.x + onPhone.width).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 720 });

  // The note leaves the page at once and is deleted after: the next test must not find it there.
  const saveRemove = page.waitForResponse(
    (res) => res.request().method() === "POST" && Boolean(res.request().headers()["next-action"]),
  );
  await kept.getByRole("button", { name: S.remove }).click();
  await expect(page.getByTestId(noteId!)).toHaveCount(0);
  await saveRemove;
});

/** The board the running test linked from. Its link would cover the register when it is retried. */
let linkedBoard: string | null = null;

test.afterEach(async ({ page }, testInfo) => {
  const board = linkedBoard;
  linkedBoard = null;
  if (!board || testInfo.status === testInfo.expectedStatus) return;
  await page.goto(board);
  const mark = page.locator('[data-testid^="cross-link-mark-"]').first();
  await mark.waitFor({ timeout: 15_000 }).catch(() => undefined);
  if (!(await mark.count())) return;
  await mark.click();
  const note = page.locator('[data-testid^="cross-link-note-"]');
  await note.getByRole("button", { name: S.remove }).click();
  const confirm = page.getByRole("dialog", { name: C.confirmDeleteLinkTitle });
  await confirm.getByRole("button", { name: C.deleteAction }).click();
  await expect(mark).toHaveCount(0, { timeout: 15_000 });
});

test("a link joins a Kanban card and a deliverable: each note opens first, then leads to the other", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const deliverable = `E2E linked deliverable ${stamp}`;
  const cardTitle = `E2E linked card ${stamp}`;
  const register = `/projects/2/deliverables?q=${stamp}`;

  await page.goto("/projects/2/deliverables?d=new");
  const form = page.getByTestId("deliverable-form");
  await form.getByLabel(messages.keyDeliverables.deliverable).fill(deliverable);
  await form.getByLabel(messages.keyDeliverables.deadline).fill("2027-03-31");
  await page.getByTestId("deliverable-save").click();
  await expect(page.getByTestId("toast-success").first()).toBeVisible({ timeout: 15_000 });

  const B = messages.boards;
  await page.goto("/projects/2/boards");
  await page.getByRole("button", { name: B.newBoard }).first().click();
  const create = page.getByRole("dialog");
  await create.getByLabel(B.name, { exact: true }).fill(`E2E link board ${stamp}`);
  await create.getByRole("button", { name: messages.actions.save }).click();
  await page.waitForURL(/\/projects\/2\/boards\/\d+$/);
  const boardPath = new URL(page.url()).pathname;
  linkedBoard = boardPath;
  await page.getByRole("button", { name: B.ui.newCard }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(B.ui.cardTitle, { exact: true }).fill(cardTitle);
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();
  await closeAlarmToast(page);

  const card = page.locator("[data-cl-anchor-key^='card:']").filter({ hasText: cardTitle }).first();
  await card.click({ button: "right" });
  await page.getByTestId("cl-menu-add-link").click();
  await expect(page.getByTestId("pending-cross-link-dock")).toBeVisible();

  await page.goto(register);
  const row = page.locator("tr[data-cl-anchor='record']").filter({ hasText: deliverable }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  // A text cell keeps the browser's own copy and paste menu; the rest of the row offers the link.
  await row.getByRole("combobox").first().click({ button: "right" });
  await page.getByTestId("cl-menu-complete-link").click();
  const link = page.getByRole("dialog", { name: C.dialogCreateLinkTitle });
  await expect(link).toContainText(deliverable);
  await expect(link).not.toContainText(messages.list.selectRow(deliverable));
  await link.getByLabel(C.dialogLinkTitleLabel).fill(`E2E card to deliverable ${stamp}`);
  await link.getByRole("button", { name: messages.actions.save }).click();
  await expect(link).toBeHidden({ timeout: 15_000 });

  const mark = page.locator('[data-testid^="cross-link-mark-"]');
  const note = page.locator('[data-testid^="cross-link-note-"]');
  const jump = page.locator('[data-testid^="cross-link-jump-"]');

  // From the card: opening the note leaves the board where it is; its link goes to the deliverable.
  await page.goto(boardPath);
  await expect(card.locator(mark)).toBeVisible({ timeout: 15_000 });
  await waitForHydrated(card.locator(mark));
  await card.locator(mark).click();
  await expect(note).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(boardPath);
  await axeClean(page);
  const body = note.getByRole("textbox", { name: S.body });
  await body.click();
  await page.keyboard.type("Ship with this");
  // Leaving by a full page load cuts a save short, so its answer is waited for.
  const kept = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === boardPath,
  );
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await kept;
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await card.locator(mark).click();
  await expect(body).toHaveText("Ship with this");
  await expect(jump).toContainText(deliverable);
  await jump.click();
  await page.waitForURL(/\/projects\/2\/deliverables/);

  // And back: the deliverable's own note leads to the card.
  await page.goto(register);
  await expect(row.locator(mark)).toBeVisible({ timeout: 15_000 });
  await waitForHydrated(row.locator(mark));
  await row.locator(mark).click();
  await expect(jump).toContainText(cardTitle);
  await jump.click();
  await page.waitForURL((url) => url.pathname === boardPath);
  await expect(card).toHaveAttribute("data-cl-highlighted", "true");

  // Taken away while its last words are still being saved.
  await card.locator(mark).click();
  await body.click();
  await page.keyboard.type("Today. ");
  await note.getByRole("button", { name: S.remove }).click();
  const confirm = page.getByRole("dialog", { name: C.confirmDeleteLinkTitle });
  await confirm.getByRole("button", { name: C.deleteAction }).click();
  await expect(card.locator(mark)).toHaveCount(0, { timeout: 15_000 });
});

test("links selected words and lands on them, opening the link's note at the other end", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const phrase = `archive folder ${stamp}`;
  const riskDesc = `E2E passage risk: on disk, include the ${phrase} before the audit.`;

  await page.goto("/projects/2/risks-issues?view=list&id=new");
  const form = page.getByTestId("risk-issue-form");
  await form.getByRole("textbox", { name: messages.risksIssues.description }).fill(riskDesc);
  await page.getByTestId("risk-issue-save").click();
  await expect(page.getByTestId("toast-success").first()).toBeVisible({ timeout: 15_000 });
  await page.goto(`/projects/2/risks-issues?view=list&q=${encodeURIComponent(String(stamp))}`);
  await closeAlarmToast(page);

  const row = page.locator("tr[data-cl-anchor='record']").filter({ hasText: riskDesc }).first();
  await expect(row).toBeVisible();
  const riskId = await row.getAttribute("data-cl-entity-id");
  // Words are linked where they can be selected (ADR-0074 §3.6): a list cell is a button whose words
  // are inert, so open the risk itself and select them in its description.
  const riskUrl = `/projects/2/risks-issues?view=list&q=${stamp}&id=${riskId}`;
  await page.goto(riskUrl);
  const description = page
    .getByTestId("risk-issue-form")
    .getByRole("textbox", { name: messages.risksIssues.description });
  await expect(description).toContainText(phrase);
  await description.evaluate((el, words) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(words) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + words.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw new Error("phrase not found");
  }, phrase);
  // Right-click on the selected words themselves: pressing anywhere else would drop the selection.
  const words = await page.evaluate(() => {
    const r = window.getSelection()!.getRangeAt(0).getClientRects()[0]!;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(words.x, words.y, { button: "right" });
  const linkItem = page.getByTestId("cl-menu-add-link");
  await expect(linkItem).toHaveText(C.addPassageLinkMenu);
  await linkItem.click();
  await expect(page.getByTestId("pending-cross-link-dock")).toBeVisible();

  const second = await context.newPage();
  await second.goto("/projects/2/decisions?view=list");
  await closeAlarmToast(second);
  await expect(second.getByTestId("pending-cross-link-dock")).toBeVisible({ timeout: 10_000 });
  await second.getByTestId("pending-cross-link-complete-here").click();
  const dialog = second.getByRole("dialog", { name: C.dialogCreateLinkTitle });
  // The selected words are the link's title until the person names it otherwise.
  await expect(dialog.getByLabel(C.dialogLinkTitleLabel)).toHaveValue(phrase);
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();

  // Other tests link to this page too, so this link is the one that quotes these words.
  const board = second.getByTestId("sticky-board");
  const passage = board
    .locator('[data-testid^="board-cross-link-passage-"]', { hasText: phrase })
    .first();
  await expect(passage).toBeVisible();
  const linkId = (await passage.getAttribute("data-testid"))!.replace(
    "board-cross-link-passage-",
    "",
  );

  // Fold the note at this end: following the link back here later opens it again.
  const linkNote = second.getByTestId(`sticky-note-link-${linkId}`);
  await linkNote.getByRole("button", { name: S.hide }).click();
  await expect(second.getByTestId(`sticky-note-link-${linkId}-mark`)).toBeVisible();

  // Follow the link from the risk's end: it lands on the selected words and marks them.
  // From the list, where the risk's end shows in its row (the sheet would cover it).
  await page.goto(`/projects/2/risks-issues?view=list&q=${stamp}`);
  const riskEnd = page
    .getByTestId(`board-cross-link-jump-${linkId}`)
    .or(page.getByTestId(`cross-link-jump-${linkId}`))
    .first();
  const riskMark = page.getByTestId(`cross-link-mark-${linkId}`);
  await expect(riskEnd.or(riskMark).first()).toBeVisible({ timeout: 15_000 });
  if (await riskMark.isVisible()) await riskMark.click();
  await expect(riskEnd).toBeVisible();
  await riskEnd.click();
  await page.waitForURL(/\/projects\/2\/decisions/);
  await expect(page.getByTestId(`sticky-note-link-${linkId}`)).toBeVisible({ timeout: 15_000 });

  await second.locator(`[data-testid="sticky-note-link-${linkId}-mark"]`).click();
  await second
    .getByTestId(`sticky-note-link-${linkId}`)
    .locator(`[data-testid="board-cross-link-jump-${linkId}"]`)
    .click();
  await second.waitForURL(/\/projects\/2\/risks-issues/);
  await expect
    .poll(() => second.evaluate(() => CSS.highlights?.has("cl-passage") ?? false), {
      timeout: 15_000,
    })
    .toBe(true);
  const marked = await second.evaluate(() => {
    const mark = CSS.highlights.get("cl-passage") as unknown as Set<Range>;
    return [...mark][0]?.toString() ?? "";
  });
  expect(marked.replace(/\s+/g, " ")).toBe(phrase);

  // Clean up from the decisions end, where the link's note is open.
  await page
    .getByTestId(`sticky-note-link-${linkId}`)
    .getByRole("button", { name: S.remove })
    .click();
  const confirm = page.getByRole("dialog", { name: C.confirmDeleteLinkTitle });
  await confirm.getByRole("button", { name: C.deleteAction }).click();
  await expect(page.getByTestId(`sticky-note-link-${linkId}`)).toHaveCount(0);
  await second.close();
});

test("a link made from words in a note stays at those words as the note scrolls, resizes and changes", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const phrase = `archive folder ${Date.now()}`;
  const M = messages.notes;
  const save = async () => {
    await page.getByTestId("note-save").click();
    await expect(page.getByTestId("note-save-state")).toHaveText(M.saved, { timeout: 30_000 });
  };

  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto("/projects/2/notes");
  await closeAlarmToast(page);
  await page.getByTestId("new-note").click();
  await page.waitForURL(/\/projects\/2\/notes\/\d+$/);
  const noteUrl = page.url();
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  const type = async (lines: string[]) => {
    for (const line of lines) {
      await page.keyboard.insertText(line);
      await page.keyboard.press("Enter");
    }
  };
  await type(Array.from({ length: 14 }, (_, i) => `Line ${i + 1} above the words.`));
  await type([`On disk, include the ${phrase}`]);
  await type(Array.from({ length: 30 }, (_, i) => `Line ${i + 1} below the words.`));
  await save();

  /** Where the end of the words is in the window, or null while this page does not have them. */
  const endOfWords = (select = false) =>
    page.evaluate(
      ([words, mark]) => {
        const root = document.querySelector("[data-sticky-sheet]")!;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.parentElement?.closest("[data-testid='sticky-board']")) continue;
          const at = node.textContent?.indexOf(words as string) ?? -1;
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + (words as string).length);
          if (mark) {
            node.parentElement!.scrollIntoView({ block: "center" });
            const selection = window.getSelection()!;
            selection.removeAllRanges();
            selection.addRange(range);
          }
          const box = range.getBoundingClientRect();
          return { x: box.right, top: box.top, bottom: box.bottom };
        }
        return null;
      },
      [phrase, select] as const,
    );

  const chosen = (await endOfWords(true))!;
  await page.mouse.click(chosen.x - 10, (chosen.top + chosen.bottom) / 2, { button: "right" });
  await page.getByTestId("cl-menu-add-link").click();
  await expect(page.getByTestId("pending-cross-link-dock")).toBeVisible();
  await page.goto("/projects/2/decisions?view=list");
  await closeAlarmToast(page);
  await page.getByTestId("pending-cross-link-complete-here").click();
  const dialog = page.getByRole("dialog", { name: C.dialogCreateLinkTitle });
  await expect(dialog.getByLabel(C.dialogLinkTitleLabel)).toHaveValue(phrase);
  await dialog.getByRole("button", { name: messages.actions.save }).click();
  await expect(dialog).toBeHidden();

  await page.goto(noteUrl);
  const sticky = page.locator('[data-testid^="sticky-note-link-"]').filter({ hasText: phrase });
  await expect(sticky).toBeVisible({ timeout: 15_000 });
  const linkId = (await sticky.getAttribute("data-testid"))!.replace("sticky-note-link-", "");
  const note = page.getByTestId(`sticky-note-link-${linkId}`);

  /** How far the note is from the end of its words, once it has settled there. */
  const awayFromWords = async () => {
    const words = (await endOfWords())!;
    const box = (await note.boundingBox())!;
    return { x: Math.round(box.x - words.x), y: Math.round(box.y - words.bottom) };
  };
  const expectAway = (away: { x: number; y: number }) =>
    expect
      .poll(async () => {
        const now = await awayFromWords();
        return Math.abs(now.x - away.x) <= 2 && Math.abs(now.y - away.y) <= 2
          ? "at its words"
          : JSON.stringify(now);
      })
      .toBe("at its words");
  const scrollNote = (top: number) =>
    page.locator(".nb-scroll").evaluate((el, to) => el.scrollTo({ top: to }), top);

  // It waits for the words to be drawn: shown before them, it would jump to them.
  expect(await endOfWords()).not.toBeNull();
  await expectAway({ x: 0, y: 4 });
  await scrollNote(260);
  await expectAway({ x: 0, y: 4 });
  await page.setViewportSize({ width: 1100, height: 800 });
  await expectAway({ x: 0, y: 4 });
  await page.setViewportSize({ width: 1400, height: 800 });
  await note.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expectAway({ x: 0, y: 4 });

  // Dragged aside, it keeps that distance from the words when lines are written above them.
  const grip = (await note.locator("[data-sticky-grip]").boundingBox())!;
  const hold = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(hold.x, hold.y);
  await page.mouse.down();
  await page.mouse.move(hold.x + 40, hold.y + 50, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await awayFromWords()).x).toBeGreaterThan(30);
  const dragged = await awayFromWords();
  await scrollNote(0);
  await editor.locator("p").first().click();
  await page.keyboard.press("Home");
  await type(["A new first line.", "And another.", "And a third."]);
  await expectAway(dragged);
  await save();
  await page.reload();
  await expect(note).toBeVisible({ timeout: 15_000 });
  expect(await endOfWords()).not.toBeNull();
  await expectAway(dragged);

  // Folded, the mark is on the line of the words, at their end.
  await note.getByRole("button", { name: S.hide }).click();
  const mark = page.getByTestId(`sticky-note-link-${linkId}-mark`);
  await expect(mark).toBeVisible();
  const words = (await endOfWords())!;
  const fold = (await mark.boundingBox())!;
  expect(Math.abs(fold.x - words.x)).toBeLessThanOrEqual(2);
  expect(fold.y + fold.height / 2).toBeGreaterThan(words.top);
  expect(fold.y + fold.height / 2).toBeLessThan(words.bottom);
  await mark.click();
  await expect(note).toBeVisible();

  // Another page of the same note does not have the words, so it does not show the note either.
  await page.getByTestId("note-pages").click();
  await page.getByTestId("note-add-page").click();
  await expect(page.getByLabel(M.pageTitle)).toHaveValue(M.newPageTitle(2), { timeout: 30_000 });
  await expect(note).toHaveCount(0);

  // Following the link from its other end turns to the page with the words.
  await page.goto("/projects/2/decisions?view=list");
  await closeAlarmToast(page);
  await page.getByTestId(`board-cross-link-jump-${linkId}`).click();
  await page.waitForURL(/\/projects\/2\/notes\/\d+/);
  await expect(note).toBeVisible({ timeout: 15_000 });

  await note.getByRole("button", { name: S.remove }).click();
  const confirm = page.getByRole("dialog", { name: C.confirmDeleteLinkTitle });
  await confirm.getByRole("button", { name: C.deleteAction }).click();
  await expect(note).toHaveCount(0);
});
