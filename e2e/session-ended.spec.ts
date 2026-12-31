import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { waitForHydrated } from "./support/datasheet";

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
  await context.clearCookies({ name: /authjs\.session-token/ });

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

test("a list cell keeps its text through an ended session and saves on Enter", async ({
  page,
  context,
}) => {
  const name = `E2E session cell ${Date.now()}`;
  const KD = messages.keyDeliverables;
  await page.goto("/projects/2/deliverables?view=list");
  const addRow = page.getByTestId("datasheet-add-row");
  const entry = addRow.getByRole("textbox", {
    name: messages.datasheet.newEntryField(KD.deliverable),
  });
  await waitForHydrated(entry);
  await entry.fill(name);
  await entry.press("Enter");
  await expect(entry).toHaveValue("");
  await page.goto(`/projects/2/deliverables?view=list&q=${encodeURIComponent(name)}`);
  const cell = page.getByTestId("data-view-table").locator("tbody textarea").first();
  await waitForHydrated(cell);
  const cookies = await context.cookies();
  await context.clearCookies({ name: /authjs\.session-token/ });

  await cell.fill(`${name} kept`);
  await cell.press("Enter");
  await expect(page.getByTestId("toast-error")).toContainText(M.sessionEnded);
  await expect(cell).toHaveValue(`${name} kept`);

  await context.addCookies(cookies);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert").filter({ hasText: M.sessionEnded })).toHaveCount(0);
  await cell.press("Enter");
  await expect(page.getByText(messages.datasheet.saved(KD.deliverable))).toBeAttached();
  await page.reload();
  await expect(cell).toHaveValue(`${name} kept`);
});
