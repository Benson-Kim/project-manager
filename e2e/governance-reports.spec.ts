import { expect, test } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { action } from "./support/tools";

/**
 * A governance report opens as a page to print, prints from there, and leads back to the report.
 * The print page has no menu, so its own link is the only way out of it in the desktop app. Runs
 * as e2e-pm on a project of its own.
 */

const R = messages.governance.reports;

test("the print view of a report prints it and leads back to it", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { prints: number };
    w.prints = 0;
    window.print = () => {
      w.prints += 1;
    };
  });
  const title = `E2E report ${Date.now()}`;
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(title);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  const id = /\/projects\/(\d+)/.exec(page.url())![1]!;

  await page.goto(`/projects/${id}/governance/reports`);
  await page.getByTestId("new-report").click();
  await page.getByLabel(R.reportTitle).fill(title);
  await page.getByRole("button", { name: R.startReport }).click();
  await page.getByRole("link", { name: title, exact: true }).click();
  await page.waitForURL(/\/governance\/reports\/\d+$/);
  const report = page.url();

  await (await action(page, "report-download-print")).click();
  await page.waitForURL(`${report}/print`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByTestId("report-print").click();
  expect(await page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(1);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByTestId("report-print-back")).toBeInViewport();
  await page.getByTestId("report-print-back").click();
  await page.waitForURL(report);
  await expect(page.getByTestId("governance-report-editor")).toBeVisible();
});
