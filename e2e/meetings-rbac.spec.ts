import { expect, test } from "@playwright/test";
import { messages } from "../src/lib/messages";

/**
 * RBAC: a Viewer reads meetings and their minutes, prints them, and changes
 * nothing. Buttons and cells are hidden or disabled, and the procs refuse
 * writes anyway (unit-tested in src/modules/meetings/tests). A Contributor's
 * "no delete" is covered by src/modules/meetings/tests/access.test.ts: one
 * more login would break the e2e login budget (LESSONS §12). Runs as
 * e2e-viewer, a Viewer on project 2.
 */

const M = messages.meetings;

test("viewer sees the list but no New meeting and no editable cells", async ({ page }) => {
  await page.goto("/projects/2/meetings?view=list&q=Progress%20Achieved");
  await expect(page.getByRole("heading", { name: M.title, level: 1 })).toBeVisible();
  await expect(page.getByText("Progress Achieved")).toBeVisible();
  await expect(page.getByTestId("new-meeting")).toHaveCount(0);
  await expect(page.getByTestId("datasheet-add-row")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", {
      name: messages.datasheet.cellLabel(M.subject, "Progress Achieved"),
    }),
  ).toHaveCount(0);
});

test("viewer workspace is read-only: no save or delete, fields disabled", async ({ page }) => {
  await page.goto("/projects/2/meetings/1");
  const form = page.getByTestId("meeting-header-form");
  await expect(form).toBeVisible();
  await expect(page.getByTestId("meeting-save")).toHaveCount(0);
  await expect(page.getByTestId("meeting-delete")).toHaveCount(0);
  await expect(form.getByLabel(M.subject)).toBeDisabled();
  await expect(form.getByLabel(M.subject)).toHaveValue("Progress Achieved");
});

test("viewer sees the participants but cannot change them", async ({ page }) => {
  await page.goto("/projects/2/meetings/1");
  const panel = page.getByTestId("participants-panel");
  const gary = panel.getByRole("group", { name: /^Gary Cantrall/ });
  const attended = gary.getByRole("radio", { name: M.attendance.attended, exact: true });
  await expect(attended).toBeChecked();
  await expect(attended).toBeDisabled();
  await expect(gary.getByRole("radio", { name: M.attendance.apology, exact: true })).toBeDisabled();
  await expect(page.getByTestId("participants-save")).toHaveCount(0);
  await expect(panel.getByLabel(M.searchParticipants)).toBeEnabled();
});

test("viewer reads the minutes and prints them but cannot change them", async ({ page }) => {
  await page.goto("/projects/2/meetings/1");
  const minutes = page.getByTestId("minutes");
  await expect(minutes.getByTestId("action-items-table")).toBeVisible();
  await expect(minutes.getByRole("button", { name: M.addAgendaItem, exact: true })).toHaveCount(0);
  await expect(minutes.getByRole("button", { name: /^(Edit|Delete|Move) / })).toHaveCount(0);

  await page.getByTestId("minutes-print-link").click();
  await page.waitForURL(/\/projects\/2\/meetings\/1\/print$/);
  await expect(
    page
      .getByTestId("printed-minutes")
      .getByRole("heading", { name: "Progress Achieved", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("print-present")).toContainText("Gary Cantrall");
  await expect(page.getByTestId("print-apologies")).toContainText("Test2Firstname");
});
