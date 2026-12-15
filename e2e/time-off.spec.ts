import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";

const N = messages.todoItems.nonWorkingDays;

async function openDaysOff(page: Page) {
  await page.getByTestId("todo-more").click();
  await page.getByTestId("calendar-days-off").click();
  await expect(page.getByTestId("non-working-save")).toBeVisible();
}

test("one person has two time-off entries on one day, and takes each off", async ({ page }) => {
  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("todo-view-calendar").click();
  await expect(page.getByTestId("todo-calendar")).toBeVisible();

  await openDaysOff(page);
  const cell = page.locator('[data-testid="non-working-day"][data-day$="-15"]:not([disabled])');
  const day = (await cell.getAttribute("data-day"))!;
  const entries = page.locator(`[data-testid="non-working-marked"][data-day="${day}"]`);
  while ((await entries.count()) > 0) {
    const before = await entries.count();
    await entries.first().click();
    await expect(entries).toHaveCount(before - 1, { timeout: 15_000 });
  }

  await cell.click();
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("non-working-save").click();
  await expect(page.getByTestId("non-working-save")).toHaveCount(0, { timeout: 15_000 });

  await openDaysOff(page);
  await expect(cell).toHaveAttribute("data-marks", "1");
  await cell.click();
  await page.getByLabel(N.kindLabel).selectOption("training");
  await page.getByTestId("non-working-save").click();
  await expect(page.getByTestId("non-working-save")).toHaveCount(0, { timeout: 15_000 });

  const marks = page.locator(`table [data-testid="calendar-non-working"][data-day="${day}"]`);
  await expect(marks).toHaveCount(2);
  await expect(marks.nth(0)).toHaveAttribute("data-kind", "vacation");
  await expect(marks.nth(1)).toHaveAttribute("data-kind", "training");

  await openDaysOff(page);
  await expect(cell).toHaveAttribute("data-marks", "2");
  await expect(entries).toHaveCount(2);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? "")),
  ).toEqual([]);

  await entries.first().click();
  await expect(entries).toHaveCount(1, { timeout: 15_000 });
  await entries.first().click();
  await expect(entries).toHaveCount(0, { timeout: 15_000 });
  await expect(cell).toHaveAttribute("data-marks", "0");
});
