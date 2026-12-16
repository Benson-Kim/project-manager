import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";

/**
 * Project math on project 2, as e2e-pm: the cards open from the Financials menu, send a result to
 * the quick calculator, keep what was typed while filtered out, take a picked currency and fit a
 * phone. Axe in light and dark.
 */

const M = messages.financials.projectMath;
const EV = M.earnedValue;
const URL = "/projects/2/financials/project-math";

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

function card(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

/**
 * The earned value card with its typed figures showing: a project with budgets opens on its live
 * figures, and the cards start empty, so the example figures are typed here.
 */
async function typedEv(page: Page, example = false) {
  const ev = card(page, EV.name);
  const typed = ev.getByRole("button", {
    name: messages.financialControl.evm.modes.manual,
    exact: true,
  });
  if ((await typed.count()) > 0) {
    // A click before hydration does nothing, so it is retried until the typed figures show.
    await expect(async () => {
      if ((await typed.getAttribute("aria-pressed")) !== "true") await typed.click();
      await expect(ev.getByLabel(EV.bac)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
  if (example) {
    for (const [label, value] of [
      [EV.bac, "250000"],
      [EV.pv, "120000"],
      [EV.ev, "110000"],
      [EV.ac, "130000"],
    ] as const) {
      await ev.getByLabel(label).fill(value);
    }
  }
  return ev;
}

test("opens from the Financials menu with every card", async ({ page }) => {
  await page.goto("/projects/2/financials");
  const G = messages.projects.sectionGroups;
  const sections = page.getByRole("navigation", { name: messages.projects.sectionsNav });
  const strategy = sections.getByRole("button", { name: G.strategy, exact: true });
  // A click before hydration does nothing, so it is retried until the group opens.
  await expect(async () => {
    if ((await strategy.getAttribute("aria-expanded")) !== "true") await strategy.click();
    await expect(strategy).toHaveAttribute("aria-expanded", "true", { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  // The group's panel is portalled to <body>, outside the nav; Financials is a group inside it.
  await page
    .getByRole("group", { name: messages.projects.financialsSection, exact: true })
    .getByRole("link", { name: M.title, exact: true })
    .click();
  await page.waitForURL(/\/projects\/2\/financials\/project-math/);
  await expect(page.getByRole("heading", { name: M.title, level: 1 })).toBeVisible();
  await expect(page.locator("section[aria-label]")).toHaveCount(10);
  await expect((await typedEv(page, true)).getByTestId("ev-cpi")).toHaveText("0.85");
});

for (const scheme of ["light", "dark"] as const) {
  test(`axe: every card is clean (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(URL);
    await expect(card(page, EV.name)).toBeVisible();
    await axe(page);
  });
}

test("a card result goes into the calculator's sum", async ({ page }) => {
  await page.goto(URL);
  await closeAlarmToast(page);
  await (
    await typedEv(page, true)
  )
    .getByRole("button", { name: new RegExp(`^${EV.useCpi}\\b`) })
    .click();
  const panel = page.getByTestId("quick-calculator-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel(messages.financials.quickCalculator.sum)).toHaveValue(
    "0.8461538462",
  );
  await expect(
    page.getByTestId("toast-info").filter({ hasText: M.sent(EV.useCpi, "0.85") }),
  ).toBeVisible();
  await axe(page);
});

test("a filtered-out card keeps what was typed", async ({ page }) => {
  await page.goto(URL);
  const filters = page.getByRole("group", { name: M.filters, exact: true });
  const ev = await typedEv(page);
  await ev.getByLabel(EV.bac).fill("260000");

  await filters.getByRole("button", { name: M.categories.money, exact: true }).click();
  await expect(filters.getByRole("button", { name: M.categories.money })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(ev).toBeHidden();
  await expect(card(page, M.percent.name)).toBeVisible();

  await filters.getByRole("button", { name: M.all, exact: true }).click();
  await expect(ev).toBeVisible();
  await expect(ev.getByLabel(EV.bac)).toHaveValue("260000");
});

test("saved figures come back after a reload, and reset empties them", async ({ page }) => {
  const bac = async () => (await typedEv(page)).getByLabel(EV.bac);
  const form = page.locator("form").filter({ hasText: M.reset });
  const saveAndReload = async () => {
    await form.getByRole("button", { name: messages.actions.save, exact: true }).click();
    await expect(page.getByTestId("toast-success").filter({ hasText: M.saved })).toBeVisible();
    await page.reload();
  };

  await page.goto(URL);
  await (await bac()).fill("263000");
  await saveAndReload();
  await expect(await bac()).toHaveValue("263000");

  const reset = form.getByRole("button", { name: M.reset, exact: true });
  // A click before hydration does nothing, so it is retried until the figures are empty.
  await expect(async () => {
    await reset.click();
    await expect(await bac()).toHaveValue("", { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await saveAndReload();
  await expect(await bac()).toHaveValue("");
});

test("a picked currency shows its symbol on the figures", async ({ page }) => {
  await page.goto(URL);
  const currency = page.getByRole("group", { name: M.currency, exact: true });
  const euro = currency.getByRole("button", { name: "EUR", exact: true });
  // A click before hydration does nothing, so it is retried until the button is pressed.
  await expect(async () => {
    if ((await euro.getAttribute("aria-pressed")) !== "true") await euro.click();
    await expect(euro).toHaveAttribute("aria-pressed", "true", { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByTestId("cost-total")).toHaveText(/^−?€/);
  await currency.getByRole("button", { name: "GBP", exact: true }).click();
  await expect(page.getByTestId("cost-total")).toHaveText(/^−?£/);
});

for (const width of [320, 360])
  test(`the cards never scroll the page sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(URL);
    await expect(card(page, EV.name)).toBeVisible();
    // The currencies arrive with hydration, and the longest name decides how wide their box asks to be.
    await expect(page.getByRole("option", { name: /^AFN/ })).toBeAttached();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
