import { expect, test } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";
import { openListed } from "./support/datasheet";
import { waitForRichTextEditors } from "./support/editor";
import { listedOptions } from "./support/picker";

/**
 * The participant and assignee pickers that offer the project team, and what a to-do's assignee
 * can do with it. Runs as e2e-pm on project 2; the second context is e2e-viewer, who is on it.
 */

const T = messages.todoItems;

test("a parking lot participant is picked by name and stays after a reload", async ({ page }) => {
  const item = `E2E participant ${Date.now()}`;
  await page.goto("/projects/2/parking-lot?id=new");
  await closeAlarmToast(page);
  const form = page.getByTestId("parking-lot-form");
  await waitForRichTextEditors(form);
  await form.getByLabel(messages.parkingLot.item).fill(item);
  const box = form.getByRole("combobox", { name: messages.parkingLot.participant });
  await box.click();
  await expect(listedOptions(form).first()).toBeVisible();
  const name = ((await listedOptions(form).first().textContent()) ?? "")
    .replace(` ${messages.stakeholders.teamMemberOption("").trim()}`, "")
    .trim();
  await listedOptions(form).first().click();
  await expect(box).toHaveValue(name);
  await page.getByTestId("parking-lot-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  await page.goto(`/projects/2/parking-lot?q=${encodeURIComponent(item)}`);
  await openListed(page, item);
  await expect(box).toHaveValue(name);
});

test("a viewer opens a to-do assigned to them, read-only, and no error appears", async ({
  page,
  browser,
}) => {
  const title = `E2E assigned ${Date.now()}`;
  await page.goto("/projects/2/todos");
  await closeAlarmToast(page);
  await page.getByTestId("new-todo-item").click();
  const form = page.getByTestId("todo-item-form");
  await waitForRichTextEditors(form);
  await form.getByLabel(T.todoItem).fill(title);
  await form.getByRole("combobox", { name: T.assignee }).fill("E2E Viewer");
  await listedOptions(form).filter({ hasText: "E2E Viewer" }).first().click();
  await page.getByTestId("todo-item-save").click();
  await expect(form).toHaveCount(0, { timeout: 15_000 });

  const viewer = await browser.newContext({ storageState: "e2e/.auth/viewer.json" });
  try {
    const theirs = await viewer.newPage();
    await theirs.goto(`/projects/2/todos?q=${encodeURIComponent(title)}`);
    await closeAlarmToast(theirs);
    await openListed(theirs, title);
    await expect(theirs.getByTestId("todo-item-form")).toBeVisible();
    await expect(theirs.getByTestId("todo-item-save")).toHaveCount(0);
    await expect(theirs.getByTestId("todo-item-delete")).toHaveCount(0);
    await expect(theirs.getByTestId("toast-error")).toHaveCount(0);
  } finally {
    await viewer.close();
  }
});
