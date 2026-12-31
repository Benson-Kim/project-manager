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

type Picture = { fileId: string | null; loaded: boolean; size: string | null };

/**
 * The pictures on the board: the stored file each names, whether the screen has its bytes, and how
 * large the picture in them is.
 */
async function picturesOn(page: Page): Promise<Picture[]> {
  return page.evaluate(async () => {
    const board = document.querySelector('[data-testid="whiteboard-canvas"] .excalidraw');
    const key = board && Object.keys(board).find((each) => each.startsWith("__reactFiber$"));
    type Shape = { type: string; fileId: string | null };
    type Editor = {
      scene?: { getNonDeletedElements(): Shape[] };
      files: Record<string, { dataURL: string }>;
    };
    type Fiber = { return: Fiber | null; stateNode: Editor };
    let fiber = key ? (board as unknown as Record<string, Fiber>)[key] : null;
    while (fiber && !fiber.stateNode?.scene) fiber = fiber.return;
    const editor = fiber?.stateNode;
    const sizeOf = async (dataUrl: string) => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      return `${image.naturalWidth}x${image.naturalHeight}`;
    };
    return Promise.all(
      (editor?.scene?.getNonDeletedElements() ?? [])
        .filter((each) => each.type === "image")
        .map(async ({ fileId }) => {
          const file = fileId ? editor?.files[fileId] : undefined;
          return { fileId, loaded: !!file, size: file ? await sizeOf(file.dataURL) : null };
        }),
    );
  });
}

/** The editor takes a paste only when it has the focus and the pointer is over the drawing. */
async function focusBoard(page: Page) {
  const frame = await canvasBox(page);
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
}

/** Pastes a picture made on the page, as a copied screenshot arrives. */
async function pastePicture(
  page: Page,
  { name = "image.png", type = "image/png", width = 320, height = 200 } = {},
) {
  await focusBoard(page);
  await page.evaluate(
    async ([fileName, fileType, wide, high]) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: wide, height: high });
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#0a7";
      context.fillRect(0, 0, wide, high);
      const bytes = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!)));
      const body =
        fileType === "image/svg+xml" ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : bytes;
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([body], fileName!, { type: fileType }));
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    },
    [name, type, width, height] as const,
  );
}

const STORED = /^wb-\d+-\d+$/;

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

  test("a drawing that could not be saved offline is saved when the connection returns", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await openNewBoard(page);
    const status = page.getByTestId("whiteboard-save-status");
    await expect(status).toHaveAttribute("data-status", "saved");
    await context.setOffline(true);
    await drawRectangle(page);
    await expect(status).toHaveAttribute("data-status", "failed", { timeout: 30_000 });
    await context.setOffline(false);
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });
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

  test("a picture picked from the toolbar is stored and is still there after a reload", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Without the browser's own file picker the editor falls back to one a test can answer.
    await page.addInitScript(() => {
      Reflect.deleteProperty(Window.prototype, "showOpenFilePicker");
      Reflect.deleteProperty(window, "showOpenFilePicker");
    });
    await openNewBoard(page);
    const picture = await page.screenshot();

    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("toolbar-image").locator("xpath=..").click();
    await (await chooser).setFiles({ name: "plan.png", mimeType: "image/png", buffer: picture });
    const frame = await canvasBox(page);
    await expect(async () => {
      await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
      expect(await shapesOn(page)).toBe(1);
    }).toPass({ timeout: 30_000 });
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await page.getByTestId("whiteboard-save-now").click();
    await expect(page.getByTestId("whiteboard-save-status")).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30_000 },
    );

    const [stored] = await picturesOn(page);
    await page.reload();
    await expect
      .poll(() => picturesOn(page), { timeout: 30_000 })
      .toMatchObject([{ fileId: stored!.fileId, loaded: true, size: stored!.size }]);
  });

  test("a pasted picture is stored, can be drawn over, and survives undo, reload and print", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      window.print = () => document.body.setAttribute("data-printed", "yes");
    });
    await openNewBoard(page);
    const status = page.getByTestId("whiteboard-save-status");
    const saved = () => expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });

    await pastePicture(page);
    await expect.poll(async () => (await picturesOn(page))[0]?.loaded).toBe(true);
    const [picture] = await picturesOn(page);
    expect(picture!.fileId).toMatch(STORED);
    await drawRectangle(page);
    expect(await shapesOn(page)).toBe(2);
    await page.getByTestId("whiteboard-save-now").click();
    await saved();

    // Taken off, saved, then undone: the picture is served again.
    const src = `/api/files/${picture!.fileId!.split("-")[2]}?owner=whiteboard&inline=1`;
    // Save gave the board its keyboard back, so no click on it is needed.
    await page.keyboard.press("ControlOrMeta+a");
    await deleteShape(page).click();
    await expect.poll(() => shapesOn(page)).toBe(0);
    await expect
      .poll(async () => (await page.request.get(src)).status(), { timeout: 30_000 })
      .toBe(404);
    const undo = page.locator(".excalidraw").getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await expect.poll(() => shapesOn(page)).toBe(2);
    await expect
      .poll(async () => (await page.request.get(src)).status(), { timeout: 30_000 })
      .toBe(200);
    await saved();

    await page.reload();
    await expect
      .poll(() => picturesOn(page), { timeout: 30_000 })
      .toMatchObject([{ fileId: picture!.fileId, loaded: true }]);

    await page.getByTestId("whiteboard-print").click();
    await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
    const printed = await page.getByTestId("whiteboard-print-image").getAttribute("src");
    expect(decodeURIComponent(printed!)).toContain("data:image/png;base64,");

    // Someone who cannot open the project cannot open its picture.
    const outsider = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
    expect((await outsider.request.get(new URL(src, page.url()).href)).status()).toBe(404);
    await outsider.close();
  });

  test("a picture reaches a second screen, and a copy on another whiteboard is its own", async ({
    page,
    context,
  }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const second = await context.newPage();
    await second.goto(page.url());
    await expect(second.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
    await page.bringToFront();
    await pastePicture(page);
    await expect.poll(async () => (await picturesOn(page))[0]?.loaded).toBe(true);
    const [original] = await picturesOn(page);
    await second.bringToFront();
    await expect
      .poll(() => picturesOn(second), { timeout: 30_000 })
      .toMatchObject([{ fileId: original!.fileId, loaded: true }]);

    await page.bringToFront();
    await focusBoard(page);
    await page.keyboard.press("ControlOrMeta+a");
    const text = await page.evaluate(
      () =>
        new Promise<string>((done) => {
          const real = DataTransfer.prototype.setData;
          DataTransfer.prototype.setData = function (type, data) {
            if (data.includes("excalidraw/clipboard")) done(data);
            return real.call(this, type, data);
          };
          navigator.clipboard.writeText = async (data) => done(data);
          navigator.clipboard.write = async (items) =>
            done(await (await items[0]!.getType("text/plain")).text());
          document.dispatchEvent(
            new ClipboardEvent("copy", { clipboardData: new DataTransfer(), cancelable: true }),
          );
        }),
    );
    await openNewBoard(second);
    await focusBoard(second);
    await second.evaluate((data) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", data);
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    }, text);
    await expect
      .poll(async () => (await picturesOn(second))[0]?.fileId, { timeout: 30_000 })
      .toMatch(STORED);
    await expect
      .poll(async () => (await picturesOn(second))[0]?.fileId, { timeout: 30_000 })
      .not.toBe(original!.fileId);
  });

  test("a large picture keeps its own size after a reload", async ({ page }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);
    const large = [{ loaded: true, size: "2400x1500" }];

    await pastePicture(page, { width: 2400, height: 1500 });
    await expect.poll(() => picturesOn(page), { timeout: 30_000 }).toMatchObject(large);
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    const status = page.getByTestId("whiteboard-save-status");
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });

    await page.reload();
    await expect.poll(() => picturesOn(page), { timeout: 30_000 }).toMatchObject(large);
  });

  test("leaving while a picture is uploading asks first", async ({ page }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/api/files",
      async (route) => {
        await held;
        await route.continue();
      },
    );
    const status = page.getByTestId("whiteboard-save-status");

    await pastePicture(page);
    await expect(status).toHaveAttribute("data-status", "unsaved");
    const adding = page.getByTestId("whiteboard-adding-picture");
    await expect(adding).toHaveText(M.addingPicture);
    const asked = page.waitForEvent("dialog");
    await page.evaluate(() => void setTimeout(() => location.reload()));
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();

    release();
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await expect(adding).toBeHidden();
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });
  });

  test("an SVG is refused, with the reason, and nothing is left on the board", async ({ page }) => {
    test.setTimeout(120_000);
    await openNewBoard(page);
    await pastePicture(page, { name: "logo.svg", type: "image/svg+xml" });
    const told = page
      .getByTestId("toast-error")
      .filter({ hasText: messages.attachments.errors.svgNotAllowed });
    await expect(told).toHaveCount(1);
    expect(await shapesOn(page)).toBe(0);
  });

  test("pasted content that only links to its picture says what to do instead", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openNewBoard(page);
    await focusBoard(page);
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/html", '<img src="https://example.invalid/a.png">');
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    });
    const told = page.getByTestId("toast-error").filter({ hasText: M.picturePasteFailed });
    await expect(told).toHaveCount(1);
    await expect(page.locator(".excalidraw .Modal")).toHaveCount(0);
    expect(await shapesOn(page)).toBe(0);
  });

  test("pictures that cannot be loaded are reported once", async ({ page }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);
    await pastePicture(page);
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await pastePicture(page, { width: 200, height: 120 });
    await expect.poll(async () => (await picturesOn(page))[1]?.fileId).toMatch(STORED);
    await expect(page.getByTestId("whiteboard-save-status")).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30_000 },
    );

    let asked = 0;
    await page.route(/\/api\/files\/\d+/, (route) => {
      asked += 1;
      return route.fulfill({ status: 500 });
    });
    await page.reload();
    await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId("toast-error").filter({ hasText: M.pictureMissing })).toHaveCount(
      1,
    );
  });

  test("the board's menu and help carry no outside links", async ({ page }) => {
    test.setTimeout(120_000);
    await openNewBoard(page);
    await page.getByTestId("main-menu-trigger").click();
    for (const id of ["json-export-button", "image-export-button", "clear-canvas-button"]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await expect(page.locator('.excalidraw a[href^="http"]')).toHaveCount(0);
    await page.getByTestId("help-menu-item").click();
    await expect(page.locator(".HelpDialog")).toBeVisible();
    await expect(page.locator(".HelpDialog__header")).toBeHidden();
  });

  test("the maker of a shared whiteboard may delete it, another user may not", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const name = `E2E shared board ${Date.now()}`;
    await page.goto("/whiteboard");
    const field = page.getByTestId("whiteboard-name");
    await expect(field.or(page.getByTestId("whiteboard-menu"))).toBeVisible();
    if (!(await field.isVisible())) await page.getByTestId("whiteboard-new").click();
    await field.fill(name);
    await page.getByTestId("whiteboard-save").click();
    await expect(page.getByTestId("whiteboard-menu")).toContainText(name, { timeout: 30_000 });

    const other = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
    const otherPage = await other.newPage();
    await otherPage.goto(page.url());
    await expect(otherPage.getByTestId("whiteboard-menu")).toContainText(name);
    await expect(otherPage.getByTestId("whiteboard-delete")).toHaveCount(0);
    await other.close();

    await (await action(page, "whiteboard-delete")).click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText(M.deleteBody);
    await confirm.getByRole("button", { name: messages.actions.delete, exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText(name)).toHaveCount(0);
  });

  test("a rename does not overwrite one made while the dialog was open", async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);
    const openRename = async (screen: Page) => {
      await screen.getByTestId("whiteboard-menu").dblclick();
      return screen.getByRole("dialog", { name: M.renameBoard });
    };
    const mine = await openRename(page);
    await mine.getByLabel(M.nameLabel).fill(`E2E mine ${Date.now()}`);

    const second = await context.newPage();
    await second.goto(page.url());
    await expect(second.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
    const theirs = `E2E theirs ${Date.now()}`;
    const dialog = await openRename(second);
    await dialog.getByLabel(M.nameLabel).fill(theirs);
    await second.keyboard.press("Enter");
    await expect(dialog).toBeHidden();

    await page.bringToFront();
    await expect(page.getByTestId("whiteboard-menu")).toContainText(theirs, { timeout: 30_000 });
    await mine.getByTestId("whiteboard-save").click();
    await expect(mine.getByLabel(M.nameLabel)).toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("whiteboard-menu")).toContainText(theirs);

    await drawRectangle(page);
    const status = page.getByTestId("whiteboard-save-status");
    await expect(status).toHaveAttribute("data-status", "saved", { timeout: 30_000 });
  });

  test("an exported drawing is named after its whiteboard", async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, "showOpenFilePicker");
      Reflect.deleteProperty(window, "showSaveFilePicker");
    });
    await openNewBoard(page);
    await pastePicture(page);
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await page.getByTestId("main-menu-trigger").click();
    await page.getByTestId("image-export-button").click();
    const download = page.waitForEvent("download");
    await page.locator(".ImageExportModal").getByRole("button", { name: "Export to PNG" }).click();
    expect((await download).suggestedFilename()).toMatch(/^E2E whiteboard \d+.*\.png$/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".ImageExportModal")).toBeHidden();
    const exportDialog = page.locator(".excalidraw-modal-container");
    if (await exportDialog.isVisible()) {
      await exportDialog
        .locator('button[aria-label="Close"], button.Modal__close, button.Dialog__close')
        .first()
        .click()
        .catch(() => undefined);
    }
    await expect(page.getByTestId("whiteboard-menu")).toBeVisible();

    const renamed = `E2E renamed board ${Date.now()}`;
    await page.getByTestId("whiteboard-menu").dblclick();
    const renaming = page.getByRole("dialog", { name: M.renameBoard });
    await renaming.getByLabel(M.nameLabel).fill(renamed);
    await page.keyboard.press("Enter");
    await expect(renaming).toBeHidden();
    await expect(page.getByTestId("whiteboard-menu")).toContainText(renamed);
    await page.getByTestId("main-menu-trigger").click();
    await page.getByTestId("image-export-button").click();
    const second = page.waitForEvent("download");
    await page.locator(".ImageExportModal").getByRole("button", { name: "Export to PNG" }).click();
    expect((await second).suggestedFilename()).toContain(renamed);
  });
});

/** Holds every picture upload back until the returned function is called. */
async function holdUploads(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === "/api/files",
    async (route) => {
      await held;
      await route.continue();
    },
  );
  return () => release();
}

async function newBoard(page: Page, name: string) {
  const field = page.getByRole("dialog", { name: M.newBoard }).getByTestId("whiteboard-name");
  await page.getByTestId("whiteboard-new").click();
  await field.fill(name);
  await page.getByRole("dialog", { name: M.newBoard }).getByTestId("whiteboard-save").click();
}

test.describe("Whiteboard: leaving and undoing", () => {
  test("a picture drawn over while uploading is still there after undo and reload", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const release = await holdUploads(page);
    await pastePicture(page);
    await expect.poll(() => shapesOn(page)).toBe(1);
    await drawRectangle(page);
    await expect.poll(() => shapesOn(page)).toBe(2);
    release();
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await drawRectangle(page, 40);
    await expect.poll(() => shapesOn(page)).toBe(3);
    const undo = page.locator(".excalidraw").getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await undo.click();
    await expect.poll(() => shapesOn(page)).toBe(1);
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
    await page.getByTestId("whiteboard-save-now").click();
    await expect(page.getByTestId("whiteboard-save-status")).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30_000 },
    );
    await page.reload();
    await expect
      .poll(() => picturesOn(page), { timeout: 30_000 })
      .toMatchObject([{ loaded: true }]);
  });

  test("New board during an upload asks once, and goes once", async ({ page }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const release = await holdUploads(page);
    await pastePicture(page);
    await expect(page.getByTestId("whiteboard-save-status")).toHaveAttribute(
      "data-status",
      "unsaved",
    );
    const first = page.url();
    const ask = page.getByRole("dialog", { name: messages.feedback.unsavedChangesTitle });

    await newBoard(page, `E2E second ${Date.now()}`);
    await ask.getByRole("button", { name: messages.actions.cancel }).click();
    await expect(ask).toBeHidden();
    expect(page.url()).toBe(first);

    await newBoard(page, `E2E third ${Date.now()}`);
    await ask.getByRole("button", { name: messages.feedback.discard }).click();
    await expect(page).not.toHaveURL(first);
    await expect(page).toHaveURL(/\?board=\d+$/);
    await expect(ask).toBeHidden();
    release();
  });

  test("search, another project and Sign out each ask first during an upload", async ({ page }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const release = await holdUploads(page);
    await pastePicture(page);
    await expect(page.getByTestId("whiteboard-save-status")).toHaveAttribute(
      "data-status",
      "unsaved",
    );
    const board = page.url();
    const ask = page.getByRole("dialog", { name: messages.feedback.unsavedChangesTitle });
    const stay = async () => {
      await ask.getByRole("button", { name: messages.actions.cancel }).click();
      await expect(ask).toBeHidden();
      expect(page.url()).toBe(board);
      await expect.poll(() => shapesOn(page)).toBe(1);
    };

    const search = page.getByTestId("header-search-input");
    await search.fill("plan");
    await search.press("Enter");
    await stay();

    await page.getByRole("combobox", { name: messages.projects.jumpToProject }).fill("");
    await page.getByRole("option", { selected: false }).first().click();
    await stay();

    await page.getByTestId("avatar-menu").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await stay();
    release();
    await expect.poll(async () => (await picturesOn(page))[0]?.fileId).toMatch(STORED);
  });

  test("the open board is named in the address and stays open", async ({ page }) => {
    test.setTimeout(240_000);
    await openNewBoard(page);
    const bare = page.url().replace(/\?board=\d+$/, "");
    const opened = page.url();
    await page.goto(bare);
    await expect(page).toHaveURL(opened, { timeout: 30_000 });

    await page.getByTestId("toolbar-rectangle").waitFor();
    await newBoard(page, `AAA first by name ${Date.now()}`);
    await expect(page).not.toHaveURL(opened);
    await page.goBack();
    await expect(page).toHaveURL(opened);
    await page.reload();
    await expect(page).toHaveURL(opened);
    await expect(page.getByTestId("whiteboard-menu")).toContainText("E2E whiteboard");
  });
});
