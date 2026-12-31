import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { markup } from "../src/lib/messages/diagrams";
import { closeAlarmToast } from "./support/alarms";
import { caretAt } from "./support/editor";
import { action } from "./support/tools";

/**
 * Notes — the notebook workspace (ADR-0084): a notebook of pages, each page a sheet where text,
 * pictures and sticky notes share the space. Runs as e2e-pm, a Manager on project 2 and a plain
 * User, so a Contributor in the project-less shared space at /notes. Every test makes its own
 * notebook, so parallel specs do not collide.
 */

const M = messages.notes;
const S = messages.sticky;

async function axeClean(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""));
}

function editor(page: Page) {
  return page.locator('[contenteditable="true"]').first();
}

async function newNotebook(page: Page, list = "/projects/2/notes") {
  await page.goto(list);
  await page.getByTestId("new-note").click();
  await page.waitForURL(new RegExp(`${list}/\\d+$`));
  await expect(page.getByTestId("note-title")).toBeVisible();
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
}

/** The page switcher's popover: every page of the open tab, and what can be done to them. */
async function openPages(page: Page) {
  // The switcher stays open while pages are moved, so only open it when it is shut.
  const list = page.getByRole("tablist", { name: M.pages });
  if (!(await list.isVisible())) await page.getByTestId("note-pages").click();
  await expect(list).toBeVisible();
}

function pages(page: Page) {
  return page.getByRole("tablist", { name: M.pages }).getByTestId("note-tab");
}

function tabs(page: Page) {
  return page.getByRole("tablist", { name: M.tabs }).getByTestId("note-section");
}

/**
 * Saves the open page and its notebook title together, as the one Save in the header does, and
 * waits for the header to report the work written — a toast from an earlier save could still be
 * on screen, so it says nothing about this one.
 */
async function save(page: Page) {
  const state = page.getByTestId("note-save-state");
  await expect(state).toHaveText(M.unsaved);
  await page.getByTestId("note-save").click();
  await expect(state).toHaveText(M.saved, { timeout: 15_000 });
}

async function rename(page: Page, title: string) {
  await page.getByTestId("note-title").fill(title);
  await save(page);
}

async function savePage(page: Page, title: string) {
  await page.getByTestId("note-page-title").fill(title);
  await save(page);
  await openPages(page);
  await expect(pages(page).filter({ hasText: title })).toHaveCount(1);
  await page.keyboard.press("Escape");
}

async function addPage(page: Page, expected: number) {
  await openPages(page);
  await page.getByTestId("note-add-page").click();
  await openPages(page);
  await expect(pages(page)).toHaveCount(expected);
  await page.keyboard.press("Escape");
}

async function selectPage(page: Page, index: number) {
  await openPages(page);
  await pages(page).nth(index).click();
}

test("creates a notebook, renames it, builds pages, reorders and keeps everything on reload", async ({
  page,
}) => {
  const unique = `Notebook ${Date.now()}`;
  await newNotebook(page);
  await openPages(page);
  await expect(pages(page)).toHaveCount(1);
  await page.keyboard.press("Escape");

  await rename(page, unique);

  await addPage(page, 2);
  await addPage(page, 3);

  await selectPage(page, 0);
  await savePage(page, "Alpha");

  await selectPage(page, 1);
  await editor(page).click();
  await page.keyboard.type("Plain ");
  await page.keyboard.press("Control+B");
  await page.keyboard.type("strong");
  await page.keyboard.press("Control+B");
  await page
    .getByRole("toolbar", { name: "Formatting" })
    .getByRole("button", { name: "Table" })
    .click();
  await page.getByRole("menuitem", { name: "Insert table" }).click();
  await caretAt(editor(page), { inside: "tableHeader" });
  await page.keyboard.type("Cell one");
  await savePage(page, "Beta");

  await selectPage(page, 0);
  await expect(page.getByTestId("note-page-title")).toHaveValue("Alpha");
  await openPages(page);
  await page.getByTestId("note-page-move-right").click();
  await openPages(page);
  await expect(pages(page).nth(0)).toContainText("Beta");
  await expect(pages(page).nth(1)).toContainText("Alpha");
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.getByTestId("note-title")).toHaveValue(unique);
  await openPages(page);
  await expect(pages(page)).toHaveCount(3);
  await expect(pages(page).nth(0)).toContainText("Beta");
  await expect(pages(page).nth(1)).toContainText("Alpha");

  await pages(page).nth(0).click();
  await expect(page.getByTestId("note-page-title")).toHaveValue("Beta");
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  await expect(editor(page).locator("strong")).toHaveText("strong");
  await expect(editor(page).locator("table th, table td").first()).toContainText("Cell one");
});

test("an empty notebook title shows an error and saves nothing", async ({ page }) => {
  await newNotebook(page);
  await page.getByTestId("note-title").fill("");
  await page.getByTestId("note-save").click();
  // The refusal arrives as an error toast, not an in-page alert.
  await expect(
    page.getByTestId("toast-error").filter({ hasText: messages.errors.VALIDATION }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("note-title")).not.toHaveValue("");
});

test("a page keeps the typeface, size and status it was given", async ({ page }) => {
  await newNotebook(page);
  await rename(page, `Typography ${Date.now()}`);
  await editor(page).click();
  await page.keyboard.type("Set in serif");

  await page.getByTitle(M.typography).click();
  await page.getByRole("button", { name: M.fontSerif, exact: true }).click();
  await page.getByRole("button", { name: "20", exact: true }).click();
  await page.getByLabel(M.pageStatus).selectOption("in-review");
  await savePage(page, "Serif page");

  await page.reload();
  await expect(editor(page)).toContainText("Set in serif", { timeout: 15_000 });
  await expect(page.getByLabel(M.pageStatus)).toHaveValue("in-review");
  const sheet = page.locator(".nb-sheet .font-serif").first();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("font-size", "20px");
});

test("a sticky note is placed, written on and kept on reload", async ({ page }) => {
  await newNotebook(page);
  await rename(page, `Sticky ${Date.now()}`);

  await page.getByTestId("note-insert").click();
  await page.getByRole("button", { name: M.stickyNote }).click();
  const sticky = page.locator(`[data-placeholder="${S.placeholder}"]`).first();
  await expect(sticky).toBeVisible();
  await sticky.click();
  await page.keyboard.type("Ask about the budget");
  // The note keeps what was typed once the caret leaves it.
  await page.getByTestId("note-page-title").click();
  await savePage(page, "With a sticky note");

  await page.reload();
  await expect(page.locator(`[data-placeholder="${S.placeholder}"]`).first()).toHaveText(
    "Ask about the budget",
    { timeout: 15_000 },
  );
});

test("a sticky note is minimised to a small note where it was, and opens again", async ({
  page,
}) => {
  await newNotebook(page);
  await rename(page, `Folded ${Date.now()}`);

  await page.getByTestId("note-insert").click();
  await page.getByRole("button", { name: M.stickyNote }).click();
  const sticky = page.locator(`[data-placeholder="${S.placeholder}"]`).first();
  await sticky.click();
  await page.keyboard.type("Call the supplier");
  await page.getByTestId("note-page-title").click();

  const paper = page.locator('[data-testid^="note-sticky-"]').first();
  const open = (await paper.boundingBox())!;
  await paper.getByRole("button", { name: S.hide }).click();
  const mark = page.getByRole("button", { name: S.show("Call the supplier") });
  await expect(mark).toBeVisible();
  await expect(sticky).toHaveCount(0);
  const folded = (await mark.boundingBox())!;
  expect(folded.width).toBeLessThanOrEqual(24);
  expect(folded.height).toBeLessThanOrEqual(24);
  expect(Math.abs(folded.x - open.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(folded.y - open.y)).toBeLessThanOrEqual(2);
  await savePage(page, "With a folded note");

  await page.reload();
  await expect(mark).toBeVisible({ timeout: 15_000 });
  await mark.click();
  await expect(page.locator(`[data-placeholder="${S.placeholder}"]`).first()).toHaveText(
    "Call the supplier",
  );
});

test("deleting a page asks first and removes it", async ({ page }) => {
  await newNotebook(page);
  await addPage(page, 2);
  await selectPage(page, 1);
  await savePage(page, "Drop me");

  await openPages(page);
  await page.getByTestId("note-page-delete").click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Drop me" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: messages.actions.delete }).click();
  await expect(dialog).toHaveCount(0);
  await openPages(page);
  await expect(pages(page)).toHaveCount(1);
  await expect(pages(page).filter({ hasText: "Drop me" })).toHaveCount(0);

  await page.reload();
  await openPages(page);
  await expect(pages(page)).toHaveCount(1);
});

test("adding a page with unsaved edits asks before discarding them", async ({ page }) => {
  await newNotebook(page);
  await page.getByTestId("note-page-title").fill("Kickoff");
  await editor(page).click();
  await page.keyboard.type("Keep me");

  await openPages(page);
  await page.getByTestId("note-add-page").click();
  const dialog = page.getByRole("dialog").filter({ hasText: M.discardTitle });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(M.unsavedWork("Kickoff", false));
  await dialog.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(dialog).toHaveCount(0);
  await openPages(page);
  await expect(pages(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toContainText("Keep me");

  await openPages(page);
  await page.getByTestId("note-add-page").click();
  await dialog.getByRole("button", { name: messages.feedback.discard }).click();
  await openPages(page);
  await expect(pages(page)).toHaveCount(2);
});

test("leaving through the side menu with unsaved edits asks first", async ({ page }) => {
  await newNotebook(page);
  const here = page.url();
  await editor(page).click();
  await page.keyboard.type("Keep me");

  const dashboard = page.getByTestId("nav-primary").getByRole("link", { name: "Dashboard" });
  await dashboard.click();
  const dialog = page
    .getByRole("dialog")
    .filter({ hasText: messages.feedback.unsavedChangesTitle });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(page).toHaveURL(here);
  await expect(editor(page)).toContainText("Keep me");

  await dashboard.click();
  await dialog.getByRole("button", { name: messages.feedback.discard }).click();
  await expect(page).not.toHaveURL(here);
});

test("a notebook without a project lives at /notes, keeps its pages, and only an Admin deletes it", async ({
  page,
}) => {
  const unique = `Shared ${Date.now()}`;
  await newNotebook(page, "/notes");
  await rename(page, unique);
  await editor(page).click();
  await page.keyboard.type("Everyone can edit this");
  await savePage(page, "Shared page");

  await page.reload();
  await expect(page.getByTestId("note-title")).toHaveValue(unique);
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  await expect(editor(page)).toContainText("Everyone can edit this");
  await openPages(page);
  await expect(page.getByTestId("note-add-page")).toBeVisible();
  await expect(page.getByTestId("note-page-delete")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("note-print-preview")).toBeAttached();
  await expect(page.getByTestId("note-delete")).toHaveCount(0);

  await page.getByTestId("notes-back").click();
  await page.waitForURL(/\/notes$/);
  await page.getByTestId("filter-project").selectOption("none");
  await page.waitForURL(/project=none/);
  await page.getByTestId("notes-search").fill(unique);
  await page.waitForURL(/q=/);
  const row = page.getByRole("row").filter({ hasText: unique });
  await expect(row).toContainText(messages.projectPicker.none);
  await expect(row).toContainText(M.ungrouped);
});

test("/notes lists a project's notebook with its project and opens it under the project", async ({
  page,
}) => {
  const unique = `Project book ${Date.now()}`;
  await newNotebook(page);
  await rename(page, unique);
  const projectUrl = page.url();

  await page.goto(`/notes?q=${encodeURIComponent(unique)}`);
  const link = page.getByRole("link", { name: unique });
  await expect(link).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: unique })).not.toContainText(
    messages.projectPicker.none,
  );
  await link.click();
  await page.waitForURL(`${projectUrl}?find=${encodeURIComponent(unique)}`);

  await page.goto(projectUrl.replace(/\/projects\/\d+\/notes\//, "/notes/"));
  await page.waitForURL(projectUrl);
});

test("a list search opens the notebook on the page holding the text, where find, replace and Ctrl+S work", async ({
  page,
}) => {
  const R = messages.richText;
  const stamp = Date.now();
  const needle = `quartz${stamp}`;
  const title = `Find book ${stamp}`;
  await newNotebook(page);
  await rename(page, title);
  const notebookUrl = page.url();
  await savePage(page, "Alpha");
  await addPage(page, 2);
  await selectPage(page, 1);
  await editor(page).click();
  await page.keyboard.type(`One ${needle}, two ${needle}.`);
  await savePage(page, "Beta");

  await page.goto(`/projects/2/notes?q=${needle}`);
  await page.getByRole("link", { name: title }).click();
  await page.waitForURL(`${notebookUrl}?find=${needle}`);
  await expect(page.getByTestId("note-page-title")).toHaveValue("Beta");
  const find = page.getByTestId("find-input");
  await expect(find).toHaveValue(needle);
  await expect(find).toBeFocused();
  const count = page.getByTestId("find-count");
  await expect(count).toHaveText(R.matchCount(1, 2));
  await find.press("Enter");
  await expect(count).toHaveText(R.matchCount(2, 2));

  await find.press("Control+H");
  await page.getByTestId("replace-input").fill("garnet");
  await page.getByRole("button", { name: R.replaceAll }).click();
  await expect(count).toHaveText(R.noMatches);
  await expect(editor(page)).toContainText("One garnet, two garnet.");

  await page.getByTestId("replace-input").press("Escape");
  await expect(page.getByRole("search", { name: R.find })).toHaveCount(0);

  // Ctrl+S saves the open page, as it does everywhere else in the app, and only the page answers.
  await editor(page).press("Control+S");
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(messages.app.nothingToSave)).toHaveCount(0);
  await expect(page.getByTestId("note-save-state")).toHaveText(M.saved);
  await editor(page).press("Control+S");
  await expect(page.getByText(M.allSaved).first()).toBeVisible();

  await editor(page).press("End");
  await page.keyboard.type(" Three.");
  await expect(page.getByTestId("note-save-state")).toHaveText(M.unsaved);
  await page.getByTestId("note-save-state").click();
  await expect(page.getByTestId("note-save-state")).toHaveText(M.saved, { timeout: 15_000 });

  await page.goto(notebookUrl);
  await selectPage(page, 1);
  await expect(editor(page)).toContainText("One garnet, two garnet.", { timeout: 15_000 });
  await expect(editor(page)).not.toContainText(needle);
});

test("groups pages into tabs, moves a page between them, renames, reorders and removes the tabs", async ({
  page,
}) => {
  await newNotebook(page);
  await rename(page, `Tabbed ${Date.now()}`);
  await savePage(page, "One");
  await addPage(page, 2);
  await selectPage(page, 1);
  await savePage(page, "Two");
  await expect(tabs(page)).toHaveCount(0);

  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveText([M.newTabTitle(1)]);
  await openPages(page);
  await expect(pages(page)).toHaveText([/One/, /Two/]);
  await page.keyboard.press("Escape");

  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(tabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("note-page-title")).toHaveValue(M.firstPageTitle);
  await openPages(page);
  await expect(pages(page)).toHaveText([new RegExp(M.firstPageTitle)]);
  await expect(page.getByTestId("note-page-delete")).toBeEnabled();
  await page.keyboard.press("Escape");
  await savePage(page, "Three");

  await tabs(page).nth(0).click();
  await selectPage(page, 1);
  await expect(page.getByTestId("note-page-title")).toHaveValue("Two");
  await openPages(page);
  await page.getByTestId("note-page-move-to-tab").selectOption({ label: M.newTabTitle(2) });
  await expect(tabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await openPages(page);
  await expect(pages(page)).toHaveText([/Three/, /Two/]);
  await page.keyboard.press("Escape");

  await tabs(page).nth(0).click();
  await openPages(page);
  await expect(pages(page)).toHaveText([/One/]);
  // A tab's last page may move out or be deleted too.
  await expect(page.getByTestId("note-page-move-to-tab")).toBeEnabled();
  await expect(page.getByTestId("note-page-delete")).toBeEnabled();
  await page.keyboard.press("Escape");

  await tabs(page).nth(1).dblclick();
  const renaming = page.getByTestId("note-tab-title");
  await renaming.fill("Ideas");
  await renaming.press("Enter");
  await expect(renaming).toHaveCount(0);
  await expect(tabs(page).nth(1)).toHaveText("Ideas");

  await page.getByTestId("note-section-move-left").click();
  await expect(tabs(page)).toHaveText(["Ideas", M.newTabTitle(1)]);

  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(3);
  await page.getByTestId("note-tab-delete").nth(2).click();
  const deleting = page.getByRole("dialog").filter({ hasText: M.deleteTab });
  await deleting.getByRole("button", { name: messages.actions.delete }).click();
  await expect(deleting).toHaveCount(0);
  await expect(tabs(page)).toHaveText(["Ideas", M.newTabTitle(1)]);

  await page.reload();
  await expect(tabs(page)).toHaveText(["Ideas", M.newTabTitle(1)]);
  await openPages(page);
  await expect(pages(page)).toHaveText([/Three/, /Two/]);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  expect(await axeClean(page)).toEqual([]);

  // The open tab shows its × without a hover; the others keep it for the hover.
  const tabCross = (selected: boolean) =>
    tabs(page)
      .and(page.locator(`[aria-selected="${selected}"]`))
      .getByTestId("note-tab-delete");
  await expect(tabCross(true)).toHaveCSS("opacity", "1");
  await expect(tabCross(false)).toHaveCSS("opacity", "0");

  // A tab's right-click menu renames, moves and deletes that tab.
  await tabs(page).nth(1).click({ button: "right" });
  await expect(page.getByTestId("note-tab-menu-right")).toHaveCount(0);
  await page.getByTestId("note-tab-menu-left").click();
  await expect(tabs(page)).toHaveText([M.newTabTitle(1), "Ideas"]);
  await tabs(page).nth(0).click({ button: "right" });
  await expect(page.getByTestId("note-tab-menu-left")).toHaveCount(0);
  await page.getByTestId("note-tab-menu-right").click();
  await expect(tabs(page)).toHaveText(["Ideas", M.newTabTitle(1)]);
  await tabs(page).nth(1).click({ button: "right" });
  await page.getByTestId("note-tab-menu-rename").click();
  await page.getByTestId("note-tab-title").press("Escape");
  await expect(tabs(page)).toHaveText(["Ideas", M.newTabTitle(1)]);
  await tabs(page).nth(1).click({ button: "right" });
  await page.getByTestId("note-tab-menu-delete").click();
  const deletingFromMenu = page.getByRole("dialog").filter({ hasText: M.deleteTab });
  await deletingFromMenu.getByRole("button", { name: messages.actions.cancel }).click();
  await expect(tabs(page)).toHaveCount(2);

  await expect(page.getByTestId("note-tabs-remove")).toHaveText(M.removeTabs);
  await expect(page.getByTestId("note-tabs-remove")).toHaveAttribute("title", M.removeTabsHint);
  await page.getByTestId("note-tabs-remove").click();
  const removing = page.getByRole("dialog").filter({ hasText: M.removeTabsConfirm });
  await removing.getByRole("button", { name: M.removeTabs }).click();
  await expect(removing).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(0);
  await openPages(page);
  await expect(pages(page)).toHaveText([/Three/, /Two/, /One/]);

  await page.reload();
  await expect(tabs(page)).toHaveCount(0);
  await openPages(page);
  await expect(pages(page)).toHaveText([/Three/, /Two/, /One/]);
});

test("a page is numbered in the style its tab is set to, on screen and on paper", async ({
  page,
}) => {
  await newNotebook(page);
  await rename(page, `Numbered ${Date.now()}`);
  await savePage(page, "First");
  await addPage(page, 2);
  await selectPage(page, 1);
  await savePage(page, "Second");

  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(1);
  await openPages(page);
  await page.getByLabel(M.pageNumbers).selectOption("roman");
  await page.keyboard.press("Escape");
  await expect(page.locator(".nb-sheet footer")).toContainText("I / II");

  await page.reload();
  await expect(page.locator(".nb-sheet footer")).toContainText("I / II", { timeout: 15_000 });
});

test("the reviews drawer raises a comment on a page, replies to it and closes it", async ({
  page,
}) => {
  await newNotebook(page);
  // Post ends the drawer, in the corner where alarm toasts stand.
  await closeAlarmToast(page);
  await rename(page, `Reviewed ${Date.now()}`);
  await editor(page).click();
  await page.keyboard.type("The budget needs a second look");
  await savePage(page, "Up for review");

  await page.getByTestId("note-reviews").click();
  const resolvedFilter = page.getByRole("button", { name: M.statusResolved, exact: true });
  await resolvedFilter.click();
  const comment = page.getByPlaceholder(M.addComment);
  await comment.fill("Is this the signed-off figure?");
  await page.getByTestId("note-comment-post").click();
  const raised = page.getByText("Is this the signed-off figure?");
  await expect(raised).toBeVisible({ timeout: 15_000 });
  await expect(comment).toHaveValue("");

  await resolvedFilter.click();
  await expect(page.getByTestId("note-comments-empty")).toHaveText(
    M.noCommentsMarked(M.statusResolved, 1),
  );
  await page.getByRole("button", { name: M.allComments, exact: true }).click();

  await page.getByRole("button", { name: M.reply, exact: true }).first().click();
  await page.getByLabel(M.reply, { exact: true }).fill("Checking with finance");
  await page.getByTestId("note-reply-post").click();
  await expect(page.getByText("Checking with finance")).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await page.getByTestId("note-reviews").click();
  await expect(page.getByText("Is this the signed-off figure?")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Checking with finance")).toBeVisible();
});

test("the document panel records the owner, status and tags of a notebook", async ({ page }) => {
  const unique = `Documented ${Date.now()}`;
  await newNotebook(page);
  await rename(page, unique);

  await page.getByTestId("note-info").click();
  await page.getByTestId("note-owner").getByRole("combobox").fill("Amina");
  await page.getByTestId("note-status").selectOption("in-review");
  await page.getByTestId("note-tags").fill("budget");
  await page.getByTestId("note-tags").press("Enter");
  await save(page);

  await page.reload();
  await page.getByTestId("note-info").click();
  await expect(page.getByTestId("note-owner").getByRole("combobox")).toHaveValue("Amina", {
    timeout: 15_000,
  });
  await expect(page.getByTestId("note-status")).toHaveValue("in-review");
  await expect(page.getByText("#budget")).toBeVisible();
});

test("prints a notebook with each tab and its pages, and leads back to it", async ({ page }) => {
  const unique = `Printed ${Date.now()}`;
  await newNotebook(page);
  await rename(page, unique);
  await editor(page).click();
  await page.keyboard.type("First page text");
  await savePage(page, "Opening");
  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(1);
  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(page.getByTestId("note-page-title")).toHaveValue(M.firstPageTitle);
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  await editor(page).click();
  await page.keyboard.type("Second tab text");
  await savePage(page, "Follow-up");
  const notebook = page.url();

  await (await action(page, "note-print-preview")).click();
  await expect(page.getByRole("heading", { name: M.printPreview })).toBeVisible();
  await page.getByTestId("note-print-link").click();
  await page.waitForURL(`${notebook}/print`);
  const printed = page.getByTestId("printed-note");
  await expect(printed.getByRole("heading", { level: 1 })).toHaveText(unique);
  await expect(printed.getByTestId("print-note-tab")).toHaveCount(2);
  await expect(printed.getByRole("heading", { level: 2 })).toHaveText([
    M.newTabTitle(1),
    M.newTabTitle(2),
  ]);
  await expect(printed.getByTestId("print-note-page")).toHaveText([
    /Opening[\s\S]*First page text/,
    /Follow-up[\s\S]*Second tab text/,
  ]);
  await expect(page.getByTestId("note-print")).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(unique));
  expect(await axeClean(page)).toEqual([]);

  await page.getByTestId("note-print-back").click();
  await page.waitForURL(notebook);
});

test("prints a notebook without tabs as one list of pages", async ({ page }) => {
  const unique = `Plain print ${Date.now()}`;
  await newNotebook(page, "/notes");
  await rename(page, unique);
  await savePage(page, "Only page");
  await page.goto(`${page.url()}/print`);
  const printed = page.getByTestId("printed-note");
  await expect(printed.getByRole("heading", { level: 1 })).toHaveText(unique);
  await expect(printed.getByRole("heading", { level: 2 })).toHaveText(["Only page"]);
  await expect(printed.getByTestId("print-note-page")).toHaveCount(1);
});

test("keeps the editor toolbar in view, under the header, while a long page scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await newNotebook(page);
  await editor(page).click();
  for (let line = 0; line < 40; line++) await page.keyboard.press("Enter");
  await page.keyboard.type("Last line");

  const bar = page.getByTestId("note-format-bar");
  const before = (await bar.boundingBox())!;
  await page.locator(".nb-scroll").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const after = (await bar.boundingBox())!;
  // The sheet scrolls under the strip: the one toolbar never leaves the top of the workspace.
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  await bar.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type(" bold");
  await expect(editor(page).locator("strong")).toHaveText("bold");
});

test("the toolbar's menus open over the header and the page, with nothing cut off", async ({
  page,
}) => {
  // Short enough that the gallery has more room above its button than below it.
  await page.setViewportSize({ width: 900, height: 500 });
  await newNotebook(page);
  // The gallery's last shapes reach the corner where alarm toasts stand.
  await closeAlarmToast(page);

  // What is drawn at a control's middle is that control: not the header, the page, or nothing.
  const onTop = (control: Locator) =>
    control.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return hit !== null && el.contains(hit);
    });

  await page.getByTestId("rich-text-shapes").click();
  const gallery = page.getByTestId("shape-gallery");
  await expect(gallery).toBeInViewport({ ratio: 1 });
  const shapes = gallery.locator("button[data-gallery-item]");
  for (const shape of [shapes.first(), shapes.last()]) {
    await shape.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    expect(await onTop(shape)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(gallery).toBeHidden();

  await page.getByTestId("note-insert").click();
  const template = page.getByRole("button", { name: M.template, exact: true });
  await expect(template).toBeInViewport({ ratio: 1 });
  expect(await onTop(template)).toBe(true);
});

test("axe: the shared notes list has no serious or critical violations", async ({ page }) => {
  await page.goto("/notes");
  await expect(page.getByTestId("new-note")).toBeVisible();
  expect(await axeClean(page)).toEqual([]);
});

test("axe: the notes list has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects/2/notes");
  await expect(page.getByTestId("new-note")).toBeVisible();
  expect(await axeClean(page)).toEqual([]);
});

test("axe: the notebook workspace has no serious or critical violations", async ({ page }) => {
  await newNotebook(page);
  expect(await axeClean(page)).toEqual([]);
});

test("pasting a PNG into a note page uploads it and keeps the image on reload", async ({
  page,
}) => {
  await newNotebook(page);
  const ed = editor(page);
  await ed.click();
  await ed.evaluate((el) => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
      0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const dt = new DataTransfer();
    dt.items.add(new File([png], "screenshot.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });

  const img = ed.locator('img[src^="/api/files/"][src$="owner=note"]').first();
  await expect(img).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    .toBe(true);

  await savePage(page, "With screenshot");

  await page.reload();
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  const reloadedImg = editor(page).locator('img[src^="/api/files/"][src$="owner=note"]').first();
  await expect(reloadedImg).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => reloadedImg.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    .toBe(true);
});

async function pastePng(target: Locator) {
  await target.evaluate((el) => {
    const base64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
    const png = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([png], "screenshot.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
}

async function statusOf(page: Page, url: string) {
  return page.evaluate(async (u) => (await fetch(u, { cache: "no-store" })).status, url);
}

async function deleteNotebook(page: Page) {
  // Delete ends the panel, in the corner where alarm toasts stand.
  await closeAlarmToast(page);
  await (await action(page, "note-delete")).click();
  const dialog = page.getByRole("dialog", { name: M.deleteNote });
  await dialog.getByRole("button", { name: messages.actions.delete }).click();
  await page.waitForURL(/\/notes$/);
}

function uploadStatus(page: Page, noteId: string, size: number) {
  return page.evaluate(
    async ({ noteId, size }) => {
      const url = `/api/files?owner=note&ownerId=${noteId}&name=picture.png`;
      const signal = AbortSignal.timeout(30_000);
      try {
        return (await fetch(url, { method: "POST", body: new Uint8Array(size), signal })).status;
      } catch {
        // An early refusal can cut the connection before the browser reads the reply.
        return 0;
      }
    },
    { noteId, size },
  );
}

test("a note picture over 10 MB is refused, and deleting the notebook removes its pictures", async ({
  page,
}) => {
  const title = `Pictures ${Date.now()}`;
  await newNotebook(page);
  const noteId = new URL(page.url()).pathname.split("/").pop()!;
  await rename(page, title);

  expect([413, 0]).toContain(await uploadStatus(page, noteId, 10 * 1024 * 1024 + 1));

  await editor(page).click();
  await pastePng(editor(page));
  const img = editor(page).locator('img[src^="/api/files/"][src$="owner=note"]').first();
  await expect(img).toBeVisible({ timeout: 15_000 });
  const src = (await img.getAttribute("src"))!;
  await savePage(page, "With picture");
  expect(await statusOf(page, src)).toBe(200);

  await deleteNotebook(page);
  expect(await statusOf(page, src)).toBe(404);
});

test("a Viewer can neither paste nor upload a note picture", async ({ page, browser }) => {
  const title = `Viewer pictures ${Date.now()}`;
  await newNotebook(page);
  const url = page.url();
  const noteId = new URL(url).pathname.split("/").pop()!;
  await rename(page, title);

  const viewer = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
  const viewerPage = await viewer.newPage();
  await viewerPage.goto(url);
  await expect(viewerPage.getByTestId("note-title")).toHaveValue(title, { timeout: 15_000 });
  await expect(viewerPage.locator('[contenteditable="true"]')).toHaveCount(0);
  expect([403, 404]).toContain(await uploadStatus(viewerPage, noteId, 8));
  await viewer.close();

  await deleteNotebook(page);
});

/** A picture big enough to resize: the 1x1 PNG above is smaller than its own drag handles. */
async function pastePicture(target: Locator, size: { width: number; height: number }) {
  await target.evaluate(async (el, box) => {
    const canvas = document.createElement("canvas");
    canvas.width = box.width;
    canvas.height = box.height;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#36c";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "screenshot.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, size);
}

test("a pasted picture can be resized with the keyboard and keeps its size on reload", async ({
  page,
}) => {
  await newNotebook(page);
  const ed = editor(page);
  await ed.click();
  await pastePicture(ed, { width: 240, height: 120 });

  const img = ed.locator('img[src^="/api/files/"][src$="owner=note"]').first();
  await expect(img).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    .toBe(true);
  // The drag handles the client needs a mouse for; the keystroke below is the same resize.
  await expect(ed.locator('[data-resize-handle="bottom-right"]')).toHaveCount(1);

  const widthOf = (picture: Locator) => picture.evaluate((i: HTMLImageElement) => i.style.width);
  const started = await img.evaluate((i: HTMLImageElement) => i.offsetWidth);
  await img.click();
  await page.keyboard.press("Control+Shift+ArrowRight");
  await expect.poll(() => widthOf(img)).toMatch(/^\d+px$/);
  const resized = await widthOf(img);
  expect(Number.parseInt(resized, 10)).toBeGreaterThan(started);

  await savePage(page, "With a resized screenshot");

  // Only the saved width attribute can put the size back after a reload: a style never survives
  // the sanitiser, so this is the size making the round trip through the server.
  await page.reload();
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  const reloaded = editor(page).locator('img[src^="/api/files/"][src$="owner=note"]').first();
  await expect(reloaded).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => widthOf(reloaded)).toBe(resized);
});

/** The shapes, lines and pictures on the page itself, as drawn. */
const marks = (page: Page) =>
  page.getByTestId("page-canvas").locator('div[aria-hidden="true"] > svg > *');

async function drawMark(page: Page, item: string, from: [number, number], to: [number, number]) {
  await page.getByTestId("rich-text-shapes").click();
  const gallery = page.getByTestId("shape-gallery");
  await gallery.locator(`button[data-gallery-item="${item}"]`).first().click();
  const body = (await page.locator(".nb-page-body").first().boundingBox())!;
  const at = ([x, y]: [number, number]) => [body.x + x, body.y + y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 4 });
  await page.mouse.move(...at(to), { steps: 4 });
  await page.mouse.up();
}

test("shapes, an arrow and a picture sit on the page itself, and are linked, turned and grouped", async ({
  page,
}) => {
  await newNotebook(page);
  await closeAlarmToast(page);
  await rename(page, `Canvas ${Date.now()}`);
  await editor(page).click();
  await page.keyboard.type("Who approves what");

  await drawMark(page, "shape:oval", [20, 60], [120, 120]);
  await expect(marks(page)).toHaveCount(1);
  await drawMark(page, "shape:rect", [300, 60], [420, 120]);
  await expect(marks(page)).toHaveCount(2);
  // No box of its own in the text: one page, one canvas.
  await expect(page.locator(".nb-page-body [data-drawing]")).toHaveCount(0);

  // The words take the pointer again as soon as the shape is placed.
  await editor(page).getByText("Who approves what").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" here");
  await expect(editor(page)).toContainText("Who approves what here");

  const toolbar = page.getByTestId("page-canvas-toolbar");
  const edge = async (index: number) => {
    const box = (await marks(page).nth(index).boundingBox())!;
    return [box.x + box.width / 2, box.y + 1] as const;
  };
  const pickBoth = async () => {
    await page.mouse.click(...(await edge(0)));
    await page.keyboard.down("Shift");
    await page.mouse.click(...(await edge(1)));
    await page.keyboard.up("Shift");
  };
  const D = markup.arrange;
  await pickBoth();
  await toolbar.getByRole("button", { name: D.title }).click();
  await page.getByRole("menuitem", { name: D.join.elbow }).click();
  // The line and its head.
  await expect(marks(page)).toHaveCount(4);

  await pickBoth();
  await page.keyboard.press("Control+g");
  await page.keyboard.press("Alt+]");
  await expect(page.getByTestId("page-canvas").locator('g[transform^="rotate(15"]')).toHaveCount(2);

  await page.keyboard.press("Escape");
  const picture = await addPicture(page);
  await savePage(page, "Drawn on");

  await page.reload();
  await expect(marks(page)).toHaveCount(5, { timeout: 15_000 });
  await page.goto(`${page.url()}/print`);
  await expect(page.getByTestId("page-marks").locator("image")).toHaveCount(1);

  // A picture can go into the text, where the words go round it.
  await page.goBack();
  await expect(picture).toHaveCount(1, { timeout: 15_000 });
  await picture.scrollIntoViewIfNeeded();
  await picture.click({ button: "right", force: true });
  await page.getByTestId("page-picture-into-text").click();
  await expect(picture).toHaveCount(0);
  await expect(page.locator(".nb-frame img")).toHaveCount(1);
});

/** Puts a picture on the page from its file, through the Insert menu. */
async function addPicture(page: Page) {
  await page.getByTestId("note-insert").click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==",
    "base64",
  );
  await page
    .locator('input[type="file"][accept*=".png"]')
    .first()
    .setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: png });
  const picture = page.getByTestId("page-canvas").locator("image");
  await expect(picture).toHaveCount(1, { timeout: 15_000 });
  return picture;
}

test("a picture cut from one page and pasted on another keeps a file of its own", async ({
  page,
}) => {
  await newNotebook(page);
  await closeAlarmToast(page);
  await rename(page, `Moved picture ${Date.now()}`);
  await savePage(page, "First");
  await addPage(page, 2);
  await selectPage(page, 0);
  await expect(page.getByTestId("note-page-title")).toHaveValue("First");

  const picture = await addPicture(page);
  const first = (await picture.getAttribute("href"))!;
  await save(page);
  await picture.click({ force: true });
  await page.keyboard.press("Control+x");
  await expect(picture).toHaveCount(0);
  // Nothing on the notebook shows the file now, so saving takes it away.
  await save(page);
  await expect.poll(async () => (await page.request.get(first)).status()).toBe(404);

  await selectPage(page, 1);
  await expect(page.getByTestId("note-page-title")).not.toHaveValue("First");
  await drawMark(page, "shape:oval", [20, 60], [120, 120]);
  await page.keyboard.press("Control+v");
  await expect(picture).toHaveCount(1, { timeout: 15_000 });
  await save(page);
  const second = (await picture.getAttribute("href"))!;
  expect(second).not.toBe(first);
  expect((await page.request.get(second)).status()).toBe(200);
});

test("a picture stays in the text when the page has no room left for it", async ({ page }) => {
  await newNotebook(page);
  await closeAlarmToast(page);
  const picture = await addPicture(page);
  await picture.click({ button: "right", force: true });
  await page.getByTestId("page-picture-into-text").click();
  const inText = page.locator(".nb-frame img");
  await expect(inText).toHaveCount(1);
  // The Insert menu stays open for another; it would lie over the picture's own bar.
  await page.getByTestId("note-insert").click();
  await expect(page.locator('input[type="file"][accept*=".png"]')).toHaveCount(0);

  await drawMark(page, "shape:oval", [20, 60], [60, 90]);
  for (let count = 2; count <= 25; count++) {
    await page.keyboard.press("Control+d");
    await expect(marks(page)).toHaveCount(count);
  }
  for (const count of [50, 100, 200]) {
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+d");
    await expect(marks(page)).toHaveCount(count);
  }
  await page.getByTestId("page-canvas-done").click();

  await inText.click({ force: true });
  await page.getByTestId("picture-onto-page").click();
  await expect(page.getByTestId("toast-error")).toContainText(markup.full(200));
  await expect(inText).toHaveCount(1);
  await expect(marks(page)).toHaveCount(200);
});

test("a click in a shape's text moves the caret, and a reader's page is as long as its shapes", async ({
  page,
  browser,
}) => {
  await newNotebook(page);
  await closeAlarmToast(page);
  await rename(page, `Shape words ${Date.now()}`);
  await drawMark(page, "shape:rect", [100, 60], [400, 160]);
  await page.keyboard.press("Enter");
  const words = page.getByTestId("markup-shape-text");
  await words.fill("Approve");
  await words.click();
  await expect(words).toBeFocused();
  await expect(words).toHaveValue("Approve");
  await page.keyboard.press("End");
  await page.keyboard.type("d");
  await page.keyboard.press("Enter");
  await expect(words).toHaveCount(0);
  await expect(page.getByTestId("page-canvas")).toContainText("Approved");

  // Moved down past the foot of an empty page: the arrow keys go further with Shift.
  const body = page.locator(".nb-sheet").first();
  const height = async (of: Locator) => (await of.boundingBox())!.height;
  const before = await height(body);
  for (let i = 0; i < 40; i++) await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(() => height(body)).toBeGreaterThan(before + 400);
  await save(page);

  const viewer = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
  const reader = await viewer.newPage();
  await reader.goto(page.url());
  const drawn = reader.getByTestId("page-marks").locator("text").first();
  await expect(drawn).toBeVisible({ timeout: 15_000 });
  const past = async () => {
    const sheet = (await reader.locator(".nb-sheet").first().boundingBox())!;
    const mark = (await drawn.boundingBox())!;
    return mark.y + mark.height - (sheet.y + sheet.height);
  };
  await expect.poll(past).toBeLessThan(0);
  await viewer.close();
});

test("the last page of a tab and the last tab can go, and an empty note takes a new page", async ({
  page,
}) => {
  await newNotebook(page);
  await rename(page, `Emptied ${Date.now()}`);
  await page.getByTestId("note-add-tab").click();
  await expect(tabs(page)).toHaveCount(1);

  const confirm = () =>
    page.getByRole("dialog").getByRole("button", { name: messages.actions.delete }).click();
  await openPages(page);
  await page.getByTestId("note-page-delete").click();
  await confirm();
  await expect(page.getByTestId("note-no-pages")).toContainText(M.emptyTab);
  await expect(tabs(page)).toHaveCount(1);
  expect(await axeClean(page)).toEqual([]);

  await page.getByTestId("note-tab-delete").click();
  await confirm();
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId("note-no-pages")).toContainText(M.noPages);

  await page.reload();
  await page.getByTestId("note-empty-add-page").click();
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
});
