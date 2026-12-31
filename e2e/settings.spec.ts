import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_IDLE_TIMEOUT_MINUTES, NEVER_IDLE_TIMEOUT } from "../src/lib/auth/idle-timeout";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";

async function openSettings(page: Page) {
  await page.goto("/settings");
  await closeAlarmToast(page);
  return page.getByTestId("idle-timeout-setting").getByLabel(messages.settings.signIn.idleTimeout);
}

async function chooseIdleTimeout(page: Page, minutes: number) {
  const select = await openSettings(page);
  await select.selectOption(String(minutes));
  const save = page
    .getByTestId("idle-timeout-setting")
    .getByRole("button", { name: messages.actions.save });
  if (await save.isDisabled()) return;
  await save.click();
  await expect(
    page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
  ).toBeVisible({ timeout: 15_000 });
}

test("idle sign-out: the user picks Never, then 8 hours, and the choice survives a reload", async ({
  page,
}) => {
  try {
    await chooseIdleTimeout(page, NEVER_IDLE_TIMEOUT);
    let select = await openSettings(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(select).toHaveValue(String(NEVER_IDLE_TIMEOUT));
    await expect(select.locator("option:checked")).toHaveText(
      messages.settings.signIn.after(NEVER_IDLE_TIMEOUT),
    );

    await chooseIdleTimeout(page, DEFAULT_IDLE_TIMEOUT_MINUTES);
    const axe = await new AxeBuilder({ page }).include("main").analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );
    select = await openSettings(page);
    await expect(select).toHaveValue(String(DEFAULT_IDLE_TIMEOUT_MINUTES));
    await expect(select.locator("option:checked")).toHaveText(
      messages.settings.signIn.after(DEFAULT_IDLE_TIMEOUT_MINUTES),
    );
  } finally {
    await chooseIdleTimeout(page, DEFAULT_IDLE_TIMEOUT_MINUTES);
  }
});

test("progress and health: Settings shows the weights and the health rules by area", async ({
  page,
}) => {
  const L = messages.settings.scoring;
  await page.goto("/settings");
  await closeAlarmToast(page);
  await page.getByTestId("scoring-link").click();
  await expect(page).toHaveURL(/\/settings\/scoring$/);
  await expect(page.getByRole("heading", { level: 1, name: L.title })).toBeVisible();
  await expect(
    page.getByTestId("scoring-status").getByRole("row", { name: "In Progress 50%" }),
  ).toBeVisible();
  await expect(page.getByTestId("scoring-rollup-modes").getByRole("row")).toHaveCount(5);
  await expect(page.getByTestId("scoring-health-areas").getByRole("row")).toHaveCount(5);
  const axe = await new AxeBuilder({ page }).include("main").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
});

test("project menu markers: hidden when switched off, back when switched on", async ({ page }) => {
  const M = messages.settings.projectMenu;
  const choose = async (value: number) => {
    await page.goto("/settings");
    await closeAlarmToast(page);
    const form = page.getByTestId("section-markers-setting");
    await form.getByLabel(M.markers).selectOption(String(value));
    const save = form.getByRole("button", { name: messages.actions.save });
    if (await save.isDisabled()) return;
    await save.click();
    await expect(
      page.getByTestId("toast-success").filter({ hasText: messages.feedback.saved }).first(),
    ).toBeVisible({ timeout: 15_000 });
  };
  const slots = page.getByTestId("project-section-nav").locator("[data-marker]");
  try {
    await choose(0);
    await page.goto("/projects/2");
    await expect(page.getByTestId("project-form")).toBeVisible();
    await expect(slots).toHaveCount(0);

    await choose(1);
    await page.goto("/projects/2");
    await expect(slots.first()).toBeVisible({ timeout: 15_000 });
  } finally {
    await choose(1);
  }
});
