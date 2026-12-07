import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";

/**
 * Links to folders on the user's PC. A click opens them, which only the desktop
 * build can do; the web build says so. Runs as e2e-pm, a Manager on project 2.
 */

const R = messages.richText;
const FOLDER = String.raw`C:\Users\Public\CIUSS Pilot 2025`;

function editor(page: Page) {
  return page.locator('[contenteditable="true"]').first();
}

async function newNotebookWithText(page: Page, text: string) {
  await page.goto("/projects/2/notes");
  await page.getByTestId("new-note").click();
  await page.waitForURL(/\/projects\/2\/notes\/\d+$/);
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Control+A");
}

async function linkSelection(page: Page, address: string) {
  await page
    .getByRole("toolbar", { name: "Formatting" })
    .getByRole("button", { name: R.link })
    .click();
  const dialog = page.getByRole("dialog", { name: R.link });
  await dialog.getByLabel(R.linkAddress).fill(address);
  await dialog.getByRole("button", { name: R.applyLink }).click();
  return dialog;
}

async function showInReadOnlyText(page: Page, folder: string) {
  await expect(page.getByTestId("new-note")).toBeVisible({ timeout: 30_000 });
  await page.evaluate((path) => {
    const anchor = document.createElement("a");
    anchor.dataset.localPath = path;
    anchor.textContent = "Pilot files";
    anchor.id = "read-only-folder-link";
    document.querySelector("main")?.prepend(anchor);
  }, folder);
  await page.locator("#read-only-folder-link").click();
}

test("a folder typed in the link dialog is saved as a folder link and kept on reload", async ({
  page,
}) => {
  await newNotebookWithText(page, "Pilot files");
  const dialog = await linkSelection(page, FOLDER);
  await expect(dialog).toHaveCount(0);

  const link = editor(page).locator("a[data-local-path]");
  await expect(link).toHaveAttribute("data-local-path", FOLDER);
  await expect(link).not.toHaveAttribute("href", /.*/);

  await page.keyboard.press("Control+S");
  await expect(page.getByTestId("toast-success").first()).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(editor(page).locator("a[data-local-path]")).toHaveAttribute(
    "data-local-path",
    FOLDER,
  );
});

test("a program cannot be linked: the dialog says to link the folder instead", async ({ page }) => {
  await newNotebookWithText(page, "Setup");
  const dialog = await linkSelection(page, String.raw`C:\Tools\setup.exe`);
  await expect(dialog).toContainText(R.localPathBlocked);
  await expect(editor(page).locator("a[data-local-path]")).toHaveCount(0);
});

test("in the web build a folder link says where it opens, and asks nothing of the reader", async ({
  page,
}) => {
  await page.goto("/projects/2/notes");
  await showInReadOnlyText(page, FOLDER);

  await expect(page.getByTestId("toast-error").first()).toContainText(R.localPathWebOnly);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/**
 * X3: a note is only ever read in its editor, so a folder link that answers only
 * outside one looks broken. The client clicked his pasted path and nothing happened.
 */
test("a folder link opens from inside the editor, and the text stays editable", async ({
  page,
}) => {
  await newNotebookWithText(page, "Pilot files");
  await linkSelection(page, FOLDER);
  const link = editor(page).locator("a[data-local-path]");
  await expect(link).toHaveAttribute("data-local-path", FOLDER);

  // Stand in for the desktop bridge: only the desktop build can reach the disk.
  await page.evaluate(() => {
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    (window as unknown as { desktop: unknown }).desktop = {
      openLocalPath: async (path: string) => {
        opened.push(path);
        return { ok: true };
      },
    };
  });

  await link.click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    FOLDER,
  ]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("toast-error")).toHaveCount(0);

  // The click placed the caret as well, so the link text can still be typed into.
  await page.keyboard.type("!");
  await expect(editor(page)).toContainText("!");
});

test("a folder link to a program is refused when clicked", async ({ page }) => {
  await page.goto("/projects/2/notes");
  await showInReadOnlyText(page, String.raw`C:\Tools\setup.exe`);
  await expect(page.getByTestId("toast-error").first()).toContainText(R.localPathRefused);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a folder path pasted into a note becomes a folder link, a program does not", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/projects/2/notes");
  await page.getByTestId("new-note").click();
  await page.waitForURL(/\/projects\/2\/notes\/\d+$/);
  await expect(editor(page)).toBeVisible({ timeout: 15_000 });
  await editor(page).click();

  await page.evaluate((path) => navigator.clipboard.writeText(path), FOLDER);
  await page.keyboard.press("Control+V");
  const link = editor(page).locator("a[data-local-path]");
  await expect(link).toHaveAttribute("data-local-path", FOLDER);
  await expect(link).toHaveText(FOLDER);
  await expect(link).not.toHaveAttribute("href", /.*/);

  await page.keyboard.press("Enter");
  await page.evaluate(
    (path) => navigator.clipboard.writeText(path),
    String.raw`C:\Tools\setup.exe`,
  );
  await page.keyboard.press("Control+V");
  await expect(editor(page)).toContainText("setup.exe");
  await expect(link).toHaveCount(1);
});
