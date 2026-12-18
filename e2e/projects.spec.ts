import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { closeAlarmToast } from "./support/alarms";
import { expectListed } from "./support/datasheet";
import { expectFocusOnInvalid } from "./support/form";

/**
 * Projects module (#5) — create happy path, validation failure, the schedule,
 * phase & progress section, type-ahead jump, axe scans. Runs as e2e-pm
 * (storage state from auth.setup.ts).
 */

test("create project happy path — appears in the list", async ({ page }) => {
  const name = `E2E project ${Date.now()}`;
  await page.goto("/projects/new");
  await page.getByLabel(messages.projects.name).fill(name);
  await page.getByTestId("project-save").click();
  // Success navigates to the charter route; wait for the URL change first.
  await page.waitForURL(/\/projects\/\d+/);
  // The project-switcher combobox in the header displays the current project name.
  await expect(page.getByRole("combobox", { name: messages.projects.jumpToProject })).toHaveValue(
    name,
  );
  // Toast is shown after redirect — may already be gone; assert the list instead.
  await page.goto(`/projects?q=${encodeURIComponent(name)}`);
  await expectListed(page, name);
});

test("validation failure — empty name shows inline error and focuses the field to fix", async ({
  page,
}) => {
  await page.goto("/projects/new");
  await page.getByTestId("project-save").click();
  await expect(page.getByText(messages.projects.nameRequired).first()).toBeVisible();
  const summary = page.getByRole("alert").filter({ hasText: messages.errors.summaryTitle });
  await expect(summary).toBeVisible();
  await expectFocusOnInvalid(page.getByLabel(messages.projects.name));
});

test("schedule, phase & progress: a chosen phase and status save, reload and show in the list", async ({
  page,
}) => {
  const P = messages.projects;
  const name = `E2E phase ${Date.now()}`;
  await page.goto("/projects/new");
  const schedule = page.getByRole("region", { name: P.scheduleSection });
  const details = page.getByRole("region", { name: P.detailsSection });
  await expect(schedule).toBeVisible();
  for (const label of [
    P.phase,
    P.status,
    P.startDate,
    P.endDate,
    P.estimatedCompletion,
    P.statusComments,
  ]) {
    await expect(schedule.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(details.getByText(P.priority, { exact: true })).toBeVisible();
  await expect(details.getByText(P.phase, { exact: true })).toHaveCount(0);

  // "None" is the empty choice, then the client's phases.
  const phase = schedule.getByLabel(P.phase, { exact: true });
  await expect(phase).toHaveValue("");
  for (const option of [P.none, "Initiation", "Planning", "Execution", "Closure"]) {
    await expect(phase.getByRole("option", { name: option, exact: true })).toBeAttached();
  }

  await page.getByLabel(P.name).fill(name);
  await phase.selectOption("Planning");
  await schedule.getByLabel(P.status, { exact: true }).selectOption("In progress");
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  await page.reload();
  const saved = page.getByRole("region", { name: P.scheduleSection });
  await expect(saved.getByLabel(P.phase, { exact: true })).toHaveValue("Planning");
  await expect(saved.getByLabel(P.status, { exact: true })).toHaveValue("In progress");

  await page.goto(`/projects?view=list&q=${encodeURIComponent(name)}`);
  await expect(
    page.getByTestId("data-view-table").locator('thead th[data-column="ProjectPhase"]'),
  ).toContainText(P.phase);
  await expect(
    page.getByRole("combobox", { name: messages.datasheet.cellLabel(P.phase, name), exact: true }),
  ).toHaveValue("Planning");
  await page.getByRole("button", { name: messages.list.sortBy(P.phase) }).click();
  await expect(page).toHaveURL(/sort=ProjectPhase/);
});

test("type-ahead suggests seeded projects from the first characters and jumps", async ({
  page,
}) => {
  await page.goto("/projects");
  const search = page.getByTestId("projects-search");
  await search.fill("Up");
  // Debounce is 250 ms + server action; wait generously for the listbox option.
  const option = page.getByRole("option", { name: /Upgrade/ }).first();
  await expect(option).toBeVisible({ timeout: 5000 });
  await option.click();
  await page.waitForURL(/\/projects\/\d+/);
  // The project-switcher combobox shows the project name after navigation.
  await expect(page.getByRole("combobox", { name: messages.projects.jumpToProject })).toHaveValue(
    /Upgrade/,
  );
});

test("axe scan on the projects list has no serious or critical violations", async ({ page }) => {
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: messages.projects.title })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test("axe scan on the charter workspace has no serious or critical violations", async ({
  page,
}) => {
  await page.goto("/projects/2");
  await expect(page.getByTestId("project-form")).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test.describe("project workspace", () => {
  test("deep link shows project-switcher, the six menu groups, overview current", async ({
    page,
  }) => {
    await page.goto("/projects/2");
    const switcher = page.getByRole("combobox", { name: messages.projects.jumpToProject });
    await expect(switcher).toBeVisible();
    const nav = page.getByRole("navigation", { name: messages.projects.sectionsNav });
    const G = messages.projects.sectionGroups;

    await expect(nav.getByRole("button")).toHaveText([
      G.strategy,
      G.requirements,
      G.execution,
      G.governance,
      G.workspace,
      G.communication,
    ]);
    for (const button of await nav.getByRole("button").all()) {
      await expect(button).toHaveAttribute("aria-expanded", "false");
    }

    await nav.getByRole("button", { name: G.strategy }).click();
    const strategy = page.getByRole("group", { name: G.strategy });
    const overview = strategy.getByRole("link", { name: messages.projects.charterSection });
    await expect(overview).toHaveAttribute("aria-current", "page");
    await expect(overview).toHaveAttribute("href", "/projects/2");
    const financials = strategy.getByRole("group", { name: messages.projects.financialsSection });
    await expect(financials.getByRole("link")).toHaveText([
      messages.financials.budgetTab,
      messages.financials.monitoringTab,
      messages.financials.documentsTab,
      messages.financials.settings,
      messages.financials.projectMath.title,
    ]);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      messages.projects.charterSection,
    );
  });

  test("section menus stay closed until their group is clicked", async ({ page }) => {
    await page.goto("/projects/2/deliverables");
    const G = messages.projects.sectionGroups;
    const nav = page.getByRole("navigation", { name: messages.projects.sectionsNav });
    const groupBtn = nav.getByRole("button", { name: G.requirements });
    const panel = page.getByRole("group", { name: G.requirements });

    await expect(groupBtn).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveCount(0);

    await groupBtn.click();
    await expect(groupBtn).toHaveAttribute("aria-expanded", "true");
    await expect(panel.getByRole("link")).toHaveText([
      messages.projects.deliverablesSection,
      messages.projects.requirementsSection,
      messages.projects.requirementsBoardSection,
    ]);
    await expect(
      panel.getByRole("link", { name: messages.projects.deliverablesSection }),
    ).toHaveAttribute("aria-current", "page");

    await page.getByRole("heading", { level: 1 }).click();
    await expect(panel).toHaveCount(0);
    await expect(groupBtn).toHaveAttribute("aria-expanded", "false");
  });

  test("the canvas board and the stakeholder matrix are their own menu entries", async ({
    page,
  }) => {
    const G = messages.projects.sectionGroups;
    const nav = page.getByRole("navigation", { name: messages.projects.sectionsNav });

    await page.goto("/projects/2");
    await nav.getByRole("button", { name: G.requirements }).click();
    await page.getByRole("link", { name: messages.projects.requirementsBoardSection }).click();
    await expect(page).toHaveURL(/\/projects\/2\/deliverables\/canvas/);
    await nav.getByRole("button", { name: G.requirements }).click();
    const requirements = page.getByRole("group", { name: G.requirements });
    await expect(
      requirements.getByRole("link", { name: messages.projects.requirementsBoardSection }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      requirements.getByRole("link", { name: messages.projects.deliverablesSection }),
    ).not.toHaveAttribute("aria-current", "page");

    await page.goto("/projects/2/stakeholders/matrix");
    await nav.getByRole("button", { name: G.communication }).click();
    const communication = page.getByRole("group", { name: G.communication });
    await expect(communication.getByRole("link").first()).toHaveText(
      messages.stakeholders.matrix.title,
    );
    await expect(communication.getByRole("link").first()).toHaveAttribute("aria-current", "page");
    await expect(
      communication.getByRole("link", { name: messages.projects.stakeholderCommsSection }),
    ).not.toHaveAttribute("aria-current", "page");
  });

  test.describe("team cog: the permissions window (ADR-0024, ADR-0099)", () => {
    // All four change the same person's access, so they run one after another.
    test.describe.configure({ mode: "default" });
    // A full grid: the accessibility scan and the many cells need more than the default time.
    test.slow();
    const P = messages.projects.permissions;
    const F = messages.feedback;
    const person = "E2E Contributor";
    type Dialog = import("@playwright/test").Locator;

    const open = async (page: import("@playwright/test").Page) => {
      await page.goto("/projects/2");
      await closeAlarmToast(page);
      await page
        .getByTestId("assignee-list")
        .getByRole("button", { name: messages.projects.permissionsFor(person) })
        .click();
      const dialog = page.getByRole("dialog", { name: P.title(person) });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const cell = (dialog: Dialog, verb: string, section: string) =>
      dialog.getByRole("gridcell", { name: new RegExp(`^${P.cell(verb, section)}:`) });
    const summary = (dialog: Dialog) => dialog.getByTestId("permissions-summary");
    // A section's row heading: its name, then perhaps "Has custom"; never a group heading.
    const sectionRow = (dialog: Dialog, section: string) =>
      dialog.locator("[data-nav^='section:']").filter({
        hasText: new RegExp(`^${section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      });

    test("a hover control changes a cell, Save keeps it, Reset all takes it back", async ({
      page,
    }) => {
      const parking = messages.projects.parkingLotSection;
      let dialog = await open(page);
      await expect(summary(dialog)).toHaveText(P.inherited(messages.projects.accessContributor));
      await expect(cell(dialog, P.delete, parking)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, parking), P.state.defaultNo),
      );
      await cell(dialog, P.delete, parking).hover();
      await cell(dialog, P.delete, parking).getByRole("button", { name: P.allow }).click();
      await expect(cell(dialog, P.delete, parking)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, parking), P.state.allow),
      );
      await expect(summary(dialog)).toHaveText(P.overrides(1, 1));
      await dialog.getByTestId("permissions-save").click();
      await expect(dialog).toBeHidden();

      dialog = await open(page);
      await expect(cell(dialog, P.delete, parking)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, parking), P.state.allow),
      );
      const axe = await new AxeBuilder({ page }).include("[role='dialog']").analyze();
      expect(
        axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
      ).toEqual([]);
      await dialog.getByRole("button", { name: P.resetAll }).click();
      await expect(summary(dialog)).toHaveText(P.inherited(messages.projects.accessContributor));
      await dialog.getByTestId("permissions-save").click();
      await expect(dialog).toBeHidden();
    });

    test("column, group and row actions, and the right-click menu", async ({ page }) => {
      const dialog = await open(page);
      const decisions = messages.projects.decisionsSection;
      const risks = messages.projects.risksIssuesSection;

      // A column's menu changes only the rows in view.
      await dialog.getByTestId("permissions-search").fill(decisions);
      await dialog.getByRole("button", { name: P.delete, exact: true }).click();
      await page.getByRole("menuitem", { name: P.allowColumn }).click();
      await expect(summary(dialog)).toHaveText(P.overrides(1, 1));
      await dialog.getByTestId("permissions-search").fill("");
      await expect(cell(dialog, P.delete, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, risks), P.state.defaultNo),
      );

      // A row's Hide denies View and locks the rest; ↺ takes the row back.
      await sectionRow(dialog, risks).hover();
      await dialog.getByRole("button", { name: P.actionOn(P.hide, risks) }).click();
      await expect(cell(dialog, P.read, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.read, risks), P.state.deny),
      );
      await expect(cell(dialog, P.create, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.create, risks), P.state.locked),
      );
      await dialog.getByRole("button", { name: P.actionOn(P.resetSection, risks) }).click();
      await expect(cell(dialog, P.read, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.read, risks), P.state.defaultYes),
      );

      // A group's Read-only allows View and nothing else in its rows.
      const governance = messages.projects.sectionGroups.governance;
      await dialog.getByRole("rowheader", { name: governance, exact: true }).hover();
      await dialog.getByRole("button", { name: P.actionOn(P.groupReadOnly, governance) }).click();
      await expect(cell(dialog, P.create, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.create, risks), P.state.deny),
      );
      await expect(cell(dialog, P.delete, decisions)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, decisions), P.state.defaultNo),
      );

      // The right-click menu of a cell says what it does in words.
      await cell(dialog, P.update, risks).click({ button: "right" });
      const menu = page.getByRole("menu", { name: P.cell(P.update, risks) });
      await expect(menu.getByRole("menuitemradio", { name: P.deny })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await menu.getByRole("menuitemradio", { name: P.toDefault(true) }).click();
      await expect(cell(dialog, P.update, risks)).toHaveAccessibleName(
        P.cellState(P.cell(P.update, risks), P.state.defaultYes),
      );

      // Cancel leaves without a question and saves nothing.
      await dialog.getByRole("button", { name: messages.actions.cancel }).click();
      await expect(dialog).toBeHidden();
      await expect(summary(await open(page))).toHaveText(
        P.inherited(messages.projects.accessContributor),
      );
    });

    test("keyboard only: one Tab stop, arrows move, Enter opens a menu, Esc closes it first", async ({
      page,
    }) => {
      const dialog = await open(page);
      const objectives = messages.projects.objectivesSection;
      await dialog.getByRole("combobox", { name: P.presetLabel }).focus();
      await page.keyboard.press("Tab");
      await expect(cell(dialog, P.read, objectives)).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await expect(cell(dialog, P.delete, objectives)).toBeFocused();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu", { name: P.cell(P.delete, objectives) });
      await expect(menu.getByRole("menuitemradio", { name: P.allow })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(dialog).toBeVisible();
      await expect(cell(dialog, P.delete, objectives)).toBeFocused();

      await page.keyboard.press("Shift+F10");
      await page.keyboard.press("Enter");
      await expect(cell(dialog, P.delete, objectives)).toHaveAccessibleName(
        P.cellState(P.cell(P.delete, objectives), P.state.allow),
      );

      // With a change unsaved, Esc asks first.
      await page.keyboard.press("Escape");
      const ask = page.getByRole("dialog", { name: F.unsavedChangesTitle });
      await ask.getByRole("button", { name: messages.actions.cancel }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: messages.actions.close }).click();
      await ask.getByRole("button", { name: F.discard }).click();
      await expect(dialog).toBeHidden();
    });

    test("search, Overrides only and a preset that changes the level", async ({ page }) => {
      const dialog = await open(page);
      const search = dialog.getByTestId("permissions-search");
      await search.fill("no such section");
      await expect(dialog.getByText(P.noMatch)).toBeVisible();
      await dialog.getByRole("button", { name: messages.actions.clearFilters }).click();
      await expect(search).toHaveValue("");

      await dialog
        .getByRole("combobox", { name: P.presetLabel })
        .selectOption({ label: "Finance" });
      // Finance is a Viewer with the money sections open.
      await expect(summary(dialog)).toHaveText(P.overrides(6, 2));
      const only = dialog.getByRole("button", { name: P.overridesOnly });
      await only.click();
      await expect(only).toHaveAttribute("aria-pressed", "true");
      const financials = messages.projects.financialsSection;
      await expect(sectionRow(dialog, financials)).toBeVisible();
      await expect(sectionRow(dialog, messages.projects.decisionsSection)).toHaveCount(0);
      // A row put back stays in view until the filter is switched off.
      await sectionRow(dialog, financials).hover();
      await dialog.getByRole("button", { name: P.actionOn(P.resetSection, financials) }).click();
      await expect(summary(dialog)).toHaveText(P.overrides(3, 1));
      await expect(sectionRow(dialog, financials)).toBeVisible();

      await dialog.getByTestId("permissions-save").click();
      await expect(dialog).toBeHidden();
      const access = page
        .getByTestId("assignee-list")
        .getByRole("combobox", { name: messages.projects.assigneeAccessFor(person) });
      await expect(access).toHaveValue("Viewer");

      // Put the level and the cells back for the other tests.
      const again = await open(page);
      await again
        .getByRole("combobox", { name: P.presetLabel })
        .selectOption({ label: messages.projects.accessContributor });
      await again.getByRole("button", { name: P.resetAll }).click();
      await again.getByTestId("permissions-save").click();
      await expect(again).toBeHidden();
      await expect(access).toHaveValue("Contributor");
    });
  });

  test("a section link inside a group panel navigates (portalled panel is not 'outside')", async ({
    page,
  }) => {
    await page.goto("/projects/2");
    const nav = page.getByRole("navigation", { name: messages.projects.sectionsNav });
    await nav.getByRole("button", { name: messages.projects.sectionGroups.governance }).click();
    await page.getByRole("link", { name: messages.projects.parkingLotSection }).click();
    await expect(page).toHaveURL(/\/projects\/2\/parking-lot$/);
  });

  test.describe("at 360px", () => {
    test.use({ viewport: { width: 360, height: 740 } });

    test("section nav is visible without horizontal page overflow; axe clean", async ({ page }) => {
      await page.goto("/projects/2");
      await expect(page.getByTestId("project-section-nav")).toBeVisible();
      await expect(page.getByTestId("project-form")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) =>
        ["serious", "critical"].includes(v.impact ?? ""),
      );
      expect(serious).toEqual([]);
    });
  });

  test("unsaved changes guard intercepts client-side link navigation", async ({ page }) => {
    await page.goto("/projects/2");
    await expect(page.getByTestId("project-form")).toBeVisible();
    // Exact and scoped: the team grid's controls are named after "E2E Project Manager".
    const manager = page
      .getByTestId("project-form")
      .getByLabel(messages.projects.manager, { exact: true });
    await manager.fill("Guard Probe");
    // Navigate away via the sidebar Projects link — the guard intercepts it.
    await page
      .getByRole("navigation", { name: messages.app.menu })
      .getByRole("link", { name: messages.projects.title })
      .click();
    // The click is intercepted: still on the charter, confirm dialog shown.
    const dialog = page.getByRole("dialog", { name: messages.feedback.unsavedChangesTitle });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: messages.actions.cancel }).click();
    await expect(manager).toHaveValue("Guard Probe");
    await expect(page).toHaveURL(/\/projects\/2$/);
  });
});

test("business case: Do Nothing sits before the alternatives, saves and reopens", async ({
  page,
}) => {
  const P = messages.projects;
  await page.goto("/projects/new");
  await page.getByLabel(P.name).fill(`E2E do nothing ${Date.now()}`);
  const businessCase = page.getByTestId("project-business-case");
  const toggle = businessCase.getByRole("button", { name: P.businessCaseSection });
  // A click before hydration does nothing, so it is retried until the section opens.
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const top = async (label: string) =>
    (await businessCase.getByText(label, { exact: true }).first().boundingBox())?.y ?? NaN;
  const objectives = await top(P.objectiveAlignment);
  const doNothing = await top(P.doNothing);
  expect(objectives).toBeLessThan(doNothing);
  expect(doNothing).toBeLessThan(await top(P.alternativeSolutions));

  const editor = businessCase.getByRole("textbox", { name: P.doNothing, exact: true });
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("Costs keep rising");
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  await page.reload();
  const saved = page.getByTestId("project-business-case");
  await expect(saved.getByRole("button", { name: P.businessCaseSection })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(saved.getByRole("textbox", { name: P.doNothing, exact: true })).toContainText(
    "Costs keep rising",
    { timeout: 15_000 },
  );
});

test("financing: the PO / Requisition and Requisition dropdowns replace the switches, save and reopen", async ({
  page,
}) => {
  const P = messages.projects;
  await page.goto("/projects/new");
  await page.getByLabel(P.name).fill(`E2E po status ${Date.now()}`);
  const financing = page.getByRole("region", { name: P.financingSection });
  const po = financing.getByLabel(P.poRequisitionStatus, { exact: true });
  const requisition = financing.getByLabel(P.requisitionStatus, { exact: true });
  await expect(financing.getByRole("switch", { name: "Purchase order" })).toHaveCount(0);
  await expect(financing.getByRole("switch", { name: "Requisition" })).toHaveCount(0);
  await expect(po).toHaveValue("");
  for (const option of [P.none, "Draft", "Submitted", "Approved", "Invoiced"]) {
    await expect(po.getByRole("option", { name: option, exact: true })).toBeAttached();
  }
  for (const option of [P.none, "Draft", "Submitted", "Approved", "Sent for Approval"]) {
    await expect(requisition.getByRole("option", { name: option, exact: true })).toBeAttached();
  }

  await po.selectOption("Invoiced");
  await requisition.selectOption("Sent for Approval");
  await page.getByTestId("project-save").click();
  await page.waitForURL(/\/projects\/\d+/);
  await page.reload();
  const saved = page.getByRole("region", { name: P.financingSection });
  await expect(saved.getByLabel(P.poRequisitionStatus, { exact: true })).toHaveValue("Invoiced");
  await expect(saved.getByLabel(P.requisitionStatus, { exact: true })).toHaveValue(
    "Sent for Approval",
  );
});
