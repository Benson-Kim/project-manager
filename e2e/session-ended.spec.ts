import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";

const M = messages.errors;

async function openNewProject(page: Page) {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(`E2E session ${Date.now()}`);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
}

const summary = (page: Page) => page.getByRole("alert").filter({ hasText: M.summaryTitle });

test("a save after the session ended says to sign in and keeps the text", async ({
  page,
  context,
}) => {
  await openNewProject(page);
  const name = page.getByLabel(messages.projects.name);
  const typed = `E2E kept ${Date.now()}`;
  await name.fill(typed);
  const cookies = await context.cookies();
  await context.clearCookies();

  await page.getByTestId("project-save").click();
  await expect(summary(page)).toContainText(M.sessionEnded);
  await expect(summary(page).getByRole("link", { name: M.signInNewTab })).toHaveAttribute(
    "href",
    "/login",
  );
  await expect(name).toHaveValue(typed);

  await context.addCookies(cookies);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(M.sessionEnded)).toHaveCount(0);
  await page.getByTestId("project-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }),
  ).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await page.reload();
  await expect(name).toHaveValue(typed);
});

test("a save the network drops keeps the connection message", async ({ page }) => {
  await openNewProject(page);
  await page.getByLabel(messages.projects.name).fill(`E2E dropped ${Date.now()}`);
  await page.route("**/projects/**", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.getByTestId("project-save").click();
  await expect(summary(page)).toContainText(M.notReached);
  await expect(page.getByText(M.sessionEnded)).toHaveCount(0);
});
