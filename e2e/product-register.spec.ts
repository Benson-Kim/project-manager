import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";

/**
 * The product register (governance, PRINCE2 projects only): describe a product of the plan, see it
 * in the register and the tiles, take it to Approved, and find the sheet offers no product twice.
 * Runs as e2e-pm on a project of its own, so the seeded projects keep their governance mode.
 */

const L = messages.governance.products;

async function prince2Project(page: Page, name: string): Promise<string> {
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(name);
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  const id = /\/projects\/(\d+)/.exec(page.url())![1]!;
  await page.goto(`/projects/${id}`);
  await closeAlarmToast(page);
  const card = page.getByTestId("governance-mode-card");
  await card.getByLabel(messages.governance.mode.label).selectOption("PRINCE2");
  await card.getByRole("button", { name: messages.actions.save }).click();
  await expect(card.getByText(messages.governance.mode.saved)).toBeVisible({ timeout: 15_000 });
  return id;
}

async function addDeliverable(page: Page, id: string, name: string): Promise<void> {
  await page.goto(`/projects/${id}/deliverables?d=new`);
  const form = page.getByTestId("deliverable-form");
  await form.getByLabel(messages.keyDeliverables.deliverable).fill(name);
  await form.getByLabel(messages.keyDeliverables.deadline).fill("2027-03-31");
  await page.getByTestId("deliverable-save").click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.created }).first(),
  ).toBeVisible({ timeout: 15_000 });
}

test("a product is described, listed, counted and approved", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const id = await prince2Project(page, `E2E products ${stamp}`);
  const product = `E2E product ${stamp}`;
  await addDeliverable(page, id, product);

  await page.goto(`/projects/${id}/governance/products`);
  await expect(page.getByRole("heading", { name: L.title })).toBeVisible();
  await expect(page.getByTestId("product-tile-total")).toContainText("0");

  await page.getByTestId("new-product").click();
  const sheet = page.getByRole("dialog", { name: L.newItem });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("combobox", { name: L.product, exact: true })).toHaveValue(
    `1 ${product}`,
  );
  await expect(sheet.getByTestId("product-target-date")).toHaveValue("2027-03-31");
  await sheet.getByTestId("product-type").selectOption("Management");
  const owner = sheet.getByTestId("person-picker").first().getByRole("combobox");
  await owner.fill("E2E owner");
  await owner.press("Tab");
  await sheet.getByTestId("product-quality-method").fill("Peer inspection");
  await sheet.getByTestId("product-criteria").fill("Signed off by the project board");
  await sheet.getByTestId("product-save").click();
  await expect(page.getByTestId("toast-success").first()).toBeVisible({ timeout: 15_000 });
  await expect(sheet).toBeHidden();

  const row = page.getByTestId("product-row").filter({ hasText: product });
  await expect(row).toBeVisible();
  await expect(row).toContainText(L.types.Management);
  await expect(row).toContainText("E2E owner");
  await expect(row).toContainText("2027-03-31");
  await expect(row.getByTestId("product-status-pill")).toHaveText(L.statuses.Planned);
  await expect(page.getByTestId("product-tile-total")).toContainText("1");
  await expect(page.getByTestId("product-tile-approved")).toContainText("0%");

  // The one product is described, so a new description has nothing left to offer.
  await page.getByTestId("new-product").click();
  const again = page.getByRole("dialog", { name: L.newItem });
  await expect(again.getByTestId("product-nothing-to-describe")).toHaveText(L.allDescribed);

  // One the plan does not have yet is added from the box, and picked with its own date.
  const second = `E2E second product ${stamp}`;
  const box = again.getByRole("combobox", { name: L.product, exact: true });
  await box.fill(second);
  await again.getByTestId("combobox-add-new").filter({ visible: true }).click();
  const adding = page.getByTestId("deliverable-quick-form");
  await expect(adding.getByLabel(messages.keyDeliverables.deliverable)).toHaveValue(second);
  await adding.getByLabel(messages.keyDeliverables.deadline).fill("2027-04-30");
  await adding.getByTestId("deliverable-quick-save").click();
  await expect(adding).toBeHidden({ timeout: 15_000 });
  await expect(box).toHaveValue(second);
  await expect(again.getByTestId("product-target-date")).toHaveValue("2027-04-30");
  await again.getByRole("button", { name: messages.actions.cancel }).click();
  // The picked product is an unsaved change, so leaving asks first.
  await page
    .getByRole("dialog", { name: messages.feedback.unsavedChangesTitle })
    .getByRole("button", { name: messages.feedback.discard })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The product is named as the plan numbers it: "1 E2E product …".
  await row.getByRole("button", { name: L.edit(`1 ${product}`), exact: true }).click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByTestId("product-criteria")).toHaveValue("Signed off by the project board");
  await edit.getByTestId("product-status").selectOption("Approved");
  await edit.getByTestId("product-save").click();
  await expect(edit).toBeHidden({ timeout: 15_000 });
  await expect(row.getByTestId("product-status-pill")).toHaveText(L.statuses.Approved);
  await expect(page.getByTestId("product-tile-approved")).toContainText("100%");

  await page.getByTestId("product-filter-status").selectOption("Planned");
  await expect(page.getByTestId("product-register-empty")).toContainText(
    messages.list.zeroResultsBody,
  );
  await page.getByTestId("product-filter-status").selectOption("");
  await expect(row).toBeVisible();

  await expect(page.getByRole("main")).toHaveCount(1);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
