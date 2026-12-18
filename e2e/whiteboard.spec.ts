import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { action } from "./support/tools";

const M = messages.whiteboard;

async function createProject(page: Page): Promise<string> {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(`E2E whiteboard project ${Date.now()}`);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function canvasBox(page: Page) {
  const found = await page.getByTestId("whiteboard-canvas").boundingBox();
  if (!found) throw new Error("whiteboard canvas has no box");
  return found;
}

/** The drawing is on a canvas, so a shape shows only through the actions offered once it is selected. */
const deleteShape = (page: Page) =>
  page.locator(".excalidraw").getByRole("button", { name: "Delete", exact: true });

async function openNewBoard(page: Page) {
  const projectId = await createProject(page);
  await page.goto(`/projects/${projectId}/whiteboard`);
  await expect(page.getByText(M.none)).toBeVisible();
  await page.getByTestId("whiteboard-name").fill(`E2E whiteboard ${Date.now()}`);
  await page.getByTestId("whiteboard-save").click();
  await expect(page).toHaveURL(/\/whiteboard\?board=\d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
}

/** The shapes on the board, counted in the drawing it would print. */
async function shapesOn(page: Page): Promise<number> {
  return page.evaluate(() => {
    const board = document.querySelector('[data-testid="whiteboard-canvas"] .excalidraw');
    const key = board && Object.keys(board).find((each) => each.startsWith("__reactFiber$"));
    type Fiber = { return: Fiber | null; stateNode: { scene?: { getNonDeletedElements(): [] } } };
    let fiber = key ? (board as unknown as Record<string, Fiber>)[key] : null;
    while (fiber && !fiber.stateNode?.scene) fiber = fiber.return;
    return fiber?.stateNode.scene?.getNonDeletedElements().length ?? -1;
  });
}

async function drawRectangle(page: Page, shift = 0) {
  await page.getByTestId("toolbar-rectangle").locator("xpath=..").click();
  const frame = await canvasBox(page);
  const start = { x: frame.x + frame.width / 3 + shift, y: frame.y + frame.height / 3 + shift };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 160, start.y + 100, { steps: 8 });
  await page.mouse.up();
}

test.describe("Whiteboard", () => {
  test("a drawn shape saves and is still there after a reload", async ({ page }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);

    const status = page.getByTestId("whiteboard-save-status");
    await expect(status).toHaveAttribute("data-status", "saved");

    await drawRectangle(page);

    await expect(status).not.toHaveAttribute("data-status", "saved");
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });

    await page.reload();
    await expect(page.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
    await expect(deleteShape(page)).toBeHidden();
    const after = await canvasBox(page);
    await page.mouse.click(after.x + 10, after.y + after.height - 30);
    await page.keyboard.press("ControlOrMeta+a");
    await expect(deleteShape(page)).toBeVisible();
    await expect(status).toHaveAttribute("data-status", "saved");
  });

  test("the board scrolls sideways, finds its drawing, saves, prints and goes full screen", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      window.print = () => document.body.setAttribute("data-printed", "yes");
    });
    await openNewBoard(page);
    await drawRectangle(page);

    const scrollbar = page.getByRole("scrollbar", { name: M.scrollSideways });
    await scrollbar.focus();
    await page.keyboard.press("End");
    await expect(scrollbar).toHaveAttribute("aria-valuenow", "100");
    await page.keyboard.press("Home");
    await expect(scrollbar).toHaveAttribute("aria-valuenow", "0");
    await page.keyboard.press("ArrowRight");
    await expect(scrollbar).not.toHaveAttribute("aria-valuenow", "0");

    await page.keyboard.press("End");
    await page.getByTestId("whiteboard-back-to-content").click();
    await expect
      .poll(async () => Number(await scrollbar.getAttribute("aria-valuenow")))
      .toBeLessThan(100);

    const status = page.getByTestId("whiteboard-save-status");
    await page.getByTestId("whiteboard-save-now").click();
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });

    await page.getByTestId("whiteboard-print").click();
    await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
    await expect(page.getByTestId("whiteboard-print-image")).toBeAttached();

    const fullscreen = page.getByTestId("whiteboard-fullscreen");
    await fullscreen.click();
    await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
    await fullscreen.click();
    await expect(fullscreen).toHaveAttribute("aria-pressed", "false");
  });

  test("its actions are in view, go into ⋮ on a narrow screen, and work by keyboard", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNewBoard(page);
    for (const id of ["whiteboard-new", "whiteboard-delete"]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }

    // The name only picks a whiteboard.
    await page.getByTestId("whiteboard-menu").click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(1);
    await expect(page.getByRole("menuitem")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The name is renamed by double-click, or F2 from the keyboard; the focus comes back to it.
    const name = page.getByTestId("whiteboard-menu");
    await expect(name).toHaveAttribute("aria-keyshortcuts", "F2");
    await name.dblclick();
    const renaming = page.getByRole("dialog", { name: M.renameBoard });
    await expect(renaming).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(name).toBeFocused();
    await page.keyboard.press("F2");
    await expect(renaming).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(name).toBeFocused();

    // A button in the row gets the focus back when its dialog closes, wide or narrow (in ⋮).
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const remove = await action(page, "whiteboard-delete");
      await remove.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      const more = page.getByTestId("whiteboard-menu-more");
      await expect((await more.isVisible()) ? more : remove).toBeFocused();
    }
    // The page's tools stay on one line: on a phone the last go into their own ⋮.
    await expect(page.getByTestId("whiteboard-tools-more")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("with view-only rights there is no action and no empty ⋮", async ({ page, browser }) => {
    test.setTimeout(180_000);
    const name = `E2E view-only ${Date.now()}`;
    await page.goto("/projects/2/whiteboard");
    const first = page.getByTestId("whiteboard-name");
    await expect(first.or(page.getByTestId("whiteboard-menu"))).toBeVisible();
    if (!(await first.isVisible())) await page.getByTestId("whiteboard-new").click();
    await first.fill(name);
    await page.getByTestId("whiteboard-save").click();
    await expect(page.getByTestId("whiteboard-menu")).toContainText(name, { timeout: 30_000 });

    const viewer = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
    const viewerPage = await viewer.newPage();
    await viewerPage.goto(page.url());
    await expect(viewerPage.getByTestId("whiteboard-menu")).toContainText(name);
    for (const each of ["new", "delete", "menu-more"]) {
      await expect(viewerPage.getByTestId(`whiteboard-${each}`)).toHaveCount(0);
    }
    await expect(viewerPage.getByTestId("whiteboard-menu")).not.toHaveAttribute(
      "aria-keyshortcuts",
    );
    await viewer.close();

    await (await action(page, "whiteboard-delete")).click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("button", { name: messages.actions.delete, exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText(name)).toHaveCount(0);
  });

  test("two screens on one whiteboard keep each other's drawing, without a reload", async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const url = page.url();
    const open = async (screen: Page) => {
      await screen.goto(url);
      await expect(screen.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
      await screen.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));
      return screen;
    };
    /** How many shapes the server holds, read as a fresh page would. */
    const saved = async () => {
      const fresh = await context.newPage();
      await fresh.goto(url);
      await expect(fresh.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
      const count = await shapesOn(fresh);
      await fresh.close();
      return count;
    };

    // Another window of the same app.
    const second = await open(await context.newPage());
    await page.bringToFront();
    await drawRectangle(page);
    await second.bringToFront();
    await expect.poll(() => shapesOn(second), { timeout: 20_000 }).toBe(1);

    // Both draw before either hears of the other: both shapes stay, on both screens.
    await Promise.all([drawRectangle(page, 60), drawRectangle(second, 120)]);
    await expect.poll(() => shapesOn(second), { timeout: 30_000 }).toBe(3);
    await page.bringToFront();
    await expect.poll(() => shapesOn(page), { timeout: 30_000 }).toBe(3);
    await expect(page.getByTestId("conflict-dialog")).toHaveCount(0);
    await expect(second.getByTestId("conflict-dialog")).toHaveCount(0);

    // Another computer is not told, so it asks.
    const away = await browser.newContext({ storageState: "e2e/.auth/pm.json" });
    const third = await open(await away.newPage());
    await page.bringToFront();
    await drawRectangle(page, 180);
    await third.bringToFront();
    await expect.poll(() => shapesOn(third), { timeout: 45_000 }).toBe(4);

    for (const screen of [page, second, third]) {
      expect(
        await screen.evaluate(() => (window as unknown as { stayed?: boolean }).stayed ?? false),
      ).toBe(screen !== page);
    }
    expect(await saved()).toBe(4);
    await away.close();
  });
});
