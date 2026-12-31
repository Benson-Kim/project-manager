import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { action } from "./support/tools";

const button = (page: Page) => page.getByTestId("laser-pointer");
const layer = (page: Page) => page.getByTestId("laser-layer");

/** Whether the pointer's light is on the screen near a place. */
const litAt = (page: Page, x: number, y: number) =>
  layer(page).evaluate(
    (canvas: HTMLCanvasElement, [left, top]) => {
      const box = canvas.getBoundingClientRect();
      const x = (left! - box.left) * (canvas.width / box.width);
      const y = (top! - box.top) * (canvas.height / box.height);
      const pixels = canvas.getContext("2d")!.getImageData(x - 2, y - 2, 4, 4).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    },
    [x, y],
  );

async function openNewProject(page: Page) {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(`E2E laser project ${Date.now()}`);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function openNewBoard(page: Page) {
  const projectId = await openNewProject(page);
  await page.goto(`/projects/${projectId}/whiteboard`);
  await page.getByTestId("whiteboard-name").fill(`E2E laser board ${Date.now()}`);
  await page.getByTestId("whiteboard-save").click();
  await expect(page.getByTestId("toolbar-rectangle")).toBeVisible({ timeout: 30_000 });
}

// Headless Chromium hides scrollbars, and with them any difference between window and canvas.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.describe("Laser pointer", () => {
  test("follows the pointer, lets clicks through, fades, and stays on from page to page", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(layer(page)).toHaveCount(0);
    await button(page).click();
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");

    await page.mouse.move(400, 300);
    await expect.poll(() => litAt(page, 400, 300)).toBe(true);
    await page.mouse.move(700, 450, { steps: 6 });
    await expect.poll(() => litAt(page, 700, 450)).toBe(true);
    await expect.poll(() => litAt(page, 400, 300)).toBe(false);
    await expect.poll(() => litAt(page, 550, 375)).toBe(false);

    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET") sent.push(request.url());
    });
    // The app polls in the background, so one quiet round is enough: a pointer that sent
    // something would do so in every round.
    let round = 0;
    await expect
      .poll(async () => {
        sent.length = 0;
        const x = 500 + (round++ % 2) * 100;
        await page.mouse.move(x, 400, { steps: 6 });
        await expect.poll(() => litAt(page, x, 400)).toBe(true);
        return sent;
      })
      .toEqual([]);

    await page.getByTestId("sidebar").getByRole("link", { name: messages.nav.settings }).click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(layer(page)).toBeAttached();

    await button(page).click();
    await expect(layer(page)).toHaveCount(0);
    await button(page).click();
    await page.reload();
    await expect(button(page)).toHaveAttribute("aria-pressed", "false");
    await expect(layer(page)).toHaveCount(0);
  });

  test("stays on into a print page, switches there too, and is not printed", async ({ page }) => {
    const reports = messages.governance.reports;
    const title = `E2E laser report ${Date.now()}`;
    const projectId = await openNewProject(page);
    await page.goto(`/projects/${projectId}/governance/reports`);
    await page.getByTestId("new-report").click();
    await page.getByLabel(reports.reportTitle).fill(title);
    await page.getByLabel(reports.overallRag).selectOption("Green");
    await page.getByRole("button", { name: reports.startReport }).click();
    await page.getByRole("link", { name: title, exact: true }).click();
    await page.waitForURL(/\/governance\/reports\/\d+$/);
    await button(page).click();

    await (await action(page, "report-download-print")).click();
    await page.waitForURL(/\/print$/);
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(400, 300);
    await expect.poll(() => litAt(page, 400, 300)).toBe(true);

    await page.emulateMedia({ media: "print" });
    await expect(layer(page)).toBeHidden();
    await expect(button(page)).toBeHidden();
    await page.emulateMedia({ media: null });

    await page.keyboard.press("Alt+l");
    await expect(layer(page)).toHaveCount(0);
    await button(page).click();
    await expect(layer(page)).toBeAttached();
    await page.getByTestId("report-print-back").click();
    await page.waitForURL(/\/governance\/reports\/\d+$/);
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  });
  test("on a phone it is switched from the account menu", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");
    await expect(button(page)).toBeHidden();
    await page.getByTestId("avatar-menu").click();
    const item = page.getByTestId("laser-pointer-menu");
    await item.click();
    await expect(item).toHaveAttribute("aria-checked", "true");
    await expect(layer(page)).toBeAttached();
    await item.click();
    await expect(layer(page)).toHaveCount(0);
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
  });

  test("stays under the pointer when a scrollbar appears", async ({ page }) => {
    await page.goto("/");
    await button(page).click();
    await page.addStyleTag({ content: "html { overflow-y: scroll !important; }" });
    const sizes = () =>
      layer(page).evaluate((canvas: HTMLCanvasElement) => ({
        drawn: canvas.width,
        expected: Math.round(canvas.clientWidth * window.devicePixelRatio),
        scrollbar: window.innerWidth - canvas.clientWidth,
        width: canvas.clientWidth,
      }));
    await expect.poll(async () => (await sizes()).scrollbar).toBeGreaterThan(0);
    await expect.poll(async () => (await sizes()).drawn - (await sizes()).expected).toBe(0);

    const x = (await sizes()).width - 8;
    await page.mouse.move(x, 300);
    await expect.poll(() => litAt(page, x, 300)).toBe(true);
  });

  test("it can be switched in the whiteboard's full screen, by key and by button", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openNewBoard(page);
    const fullscreen = page.getByTestId("whiteboard-fullscreen");
    await fullscreen.click();
    await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
    await expect(button(page)).toBeHidden();

    await page.keyboard.press("Alt+l");
    await expect(layer(page)).toBeAttached();
    await page.mouse.move(400, 300);
    await expect.poll(() => litAt(page, 400, 300)).toBe(true);
    await page.keyboard.press("Alt+l");
    await expect(layer(page)).toHaveCount(0);

    const inBar = page.getByTestId("laser-pointer-fullscreen");
    await expect(inBar).toHaveAttribute("title", messages.app.laserPointerHint);
    await inBar.click();
    await expect(layer(page)).toHaveCount(1);
    await inBar.click();
    await expect(layer(page)).toHaveCount(0);
    await fullscreen.click();
    await expect(inBar).toBeHidden();
    await expect(button(page)).toBeVisible();
  });

  test("Alt+L switches it over an open dialog, and the dialog still works", async ({ page }) => {
    await page.goto("/projects/2/whiteboard");
    const name = page.getByTestId("whiteboard-name");
    await expect(name.or(page.getByTestId("whiteboard-menu"))).toBeVisible();
    if (!(await name.isVisible())) await page.getByTestId("whiteboard-new").click();
    await page.keyboard.press("Alt+l");
    await expect(layer(page)).toBeAttached();
    await name.click();
    await expect(name).toBeFocused();
    await name.fill("Still typing");
    await expect(name).toHaveValue("Still typing");
    await page.keyboard.press("Alt+l");
    await expect(layer(page)).toHaveCount(0);
  });
});
