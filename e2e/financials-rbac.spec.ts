import { expect, test } from "@playwright/test";
import { messages } from "../src/lib/messages";

/**
 * RBAC (ADR-0029) as e2e-viewer: financials are read-only for Viewers — no
 * create, no line or transaction controls, settings disabled — and master
 * templates are read-only for anyone but an Admin. The procs refuse the writes
 * too (FORBIDDEN_ROW; .agent-scratch/financials/proc-check.cjs locally).
 * Seeded financial 1 belongs to project 2. The document checklist (ADR-0030)
 * is read-only too: no add, copy, edit, move, remove or one-click reason; the
 * attachments list and the print, PDF and CSV outputs stay available.
 */

const M = messages.financials;

test("viewer reads financials without write controls", async ({ page }) => {
  await page.goto("/projects/2/financials");
  await page.waitForURL(/\/projects\/2\/financials\/budget/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("new-financial")).toHaveCount(0);

  await page.goto("/projects/2/financials/1");
  await expect(page.getByTestId("budget-planner")).toBeVisible();
  await expect(page.getByTestId("datasheet-add-row")).toHaveCount(0);
  await expect(
    page.getByTestId("budget-planner").getByTestId("budget-line").locator("textarea, select"),
  ).toHaveCount(0);

  await page.goto("/projects/2/financials/1?tab=monitoring");
  await expect(page.getByTestId("datasheet-add-row")).toHaveCount(0);
  await expect(page.getByTestId("export-csv")).toBeVisible();

  await page.goto("/projects/2/financials/1?tab=settings");
  await expect(page.getByTestId("save-breakdown")).toHaveCount(0);
  await expect(page.getByTestId("delete-financial")).toHaveCount(0);
  await expect(page.getByLabel(M.titleLabel, { exact: true })).toBeDisabled();
});

test("viewer reads the document checklist without write controls", async ({ page }) => {
  await page.goto("/projects/2/financials/1?tab=documents");
  await expect(page.getByTestId("documents-panel")).toBeVisible();
  await expect(page.getByTestId(/^document-\d+$/)).toHaveCount(9);
  await expect(page.getByTestId("add-document")).toHaveCount(0);
  await expect(page.getByTestId("copy-documents")).toHaveCount(0);
  await expect(page.getByTestId("use-suggestion")).toHaveCount(0);
  await expect(page.getByRole("button", { name: messages.actions.edit })).toHaveCount(0);
  await expect(page.getByRole("button", { name: M.documents.removeLabel })).toHaveCount(0);
  await expect(page.getByTestId("attachments-add-location")).toHaveCount(0);
  await expect(page.getByTestId("attachments").first()).toBeVisible();

  const pdf = await page.request.get("/projects/2/financials/1/pdf");
  expect(pdf.status()).toBe(200);
  const csv = await page.request.get("/projects/2/financials/export");
  expect(csv.status()).toBe(200);
  await page.goto("/projects/2/financials/1/print");
  await expect(page.getByTestId("financial-print")).toBeVisible();
});

test("viewer reads project math without Save or Reset", async ({ page }) => {
  const PM = M.projectMath;
  await page.goto("/projects/2/financials/project-math");
  await expect(page.getByRole("region", { name: PM.earnedValue.name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: PM.reset, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: messages.actions.save, exact: true })).toHaveCount(
    0,
  );
});

test("viewer reads templates but cannot create one", async ({ page }) => {
  await page.goto("/settings/financial-templates");
  await expect(page.getByTestId("new-template")).toHaveCount(0);
  await page.goto("/settings/financial-templates/new");
  await expect(page.getByText(messages.app.notFoundTitle)).toBeVisible();
  await expect(page.getByTestId("template-editor")).toHaveCount(0);
});
