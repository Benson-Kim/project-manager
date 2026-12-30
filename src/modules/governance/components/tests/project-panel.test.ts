import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../actions", () => ({
  listHealthCausesAction: vi.fn(),
  createLessonAction: vi.fn(),
}));

import { LiveAnnouncer } from "@/components/ui/announcer";
import { governance } from "@/lib/messages/governance";

import type { PortfolioProjectRow } from "../../schemas/portfolio";
import { listedProjects, portfolioKpis } from "../portfolio-health";
import { PortfolioHealthStrip, PortfolioTable } from "../portfolio-health-strip";
import { PortfolioHealthView } from "../portfolio-reports-hub";
import { ProjectPanel } from "../project-panel";
import { ProjectPanelCard } from "../project-panel-card";
import {
  TICKS_PER_PROJECT,
  advanceClock,
  panelProjects,
  positionOf,
  shouldTick,
  stepIndex,
  swipeStep,
  type ClockInputs,
} from "../project-panel-model";
import { panelChoiceOf, projectPanelInitScript } from "../project-panel-state";

const M = governance.projectPanel;

function row(overrides: Partial<PortfolioProjectRow> = {}): PortfolioProjectRow {
  return {
    ProjectId: 1,
    ProjectName: "Apollo",
    ProjectStatus: "In progress",
    ProjectPhase: "Execution",
    ProjectPriority: null,
    ProjectManager: null,
    StartDate: null,
    EndDate: null,
    WeightedProgressPct: 40,
    OverdueDeliverablesCount: 2,
    OverdueMilestonesCount: 1,
    NextMilestoneName: "Go live",
    NextMilestoneDate: new Date("2026-12-20"),
    OpenHighRisksCount: 3,
    OpenActionsCount: 4,
    AuthorisedBudget: 1000,
    ActualSpent: 250,
    BurnPct: 25,
    CurrencyCode: "EUR",
    MixedCurrency: false,
    LatestReportId: 9,
    LatestReportType: "PSR",
    LatestReportRag: "Amber",
    LatestReportDate: new Date("2026-12-01"),
    ComputedHealthRag: "Green",
    ...overrides,
  } as PortfolioProjectRow;
}

/** What someone reads of a project whose modules are all kept from them. */
const hiddenRow = () =>
  row({
    WeightedProgressPct: null,
    OverdueDeliverablesCount: null,
    OverdueMilestonesCount: null,
    NextMilestoneName: null,
    NextMilestoneDate: null,
    OpenHighRisksCount: null,
    OpenActionsCount: null,
    AuthorisedBudget: null,
    ActualSpent: null,
    BurnPct: null,
    CurrencyCode: null,
    MixedCurrency: null,
    LatestReportId: null,
    LatestReportType: null,
    LatestReportRag: null,
    LatestReportDate: null,
  });

const card = (of: PortfolioProjectRow, work?: Parameters<typeof ProjectPanelCard>[0]["work"]) =>
  renderToStaticMarkup(React.createElement(ProjectPanelCard, { row: of, work }));

const panel = (rows: PortfolioProjectRow[]) =>
  renderToStaticMarkup(
    React.createElement(
      LiveAnnouncer,
      null,
      React.createElement(ProjectPanel, { rows, work: null }),
    ),
  );

describe("which projects the panel shows, and where it is", () => {
  const rows = [
    row({ ProjectId: 1, ProjectName: "Beta", ComputedHealthRag: "Green" }),
    row({ ProjectId: 2, ProjectName: "Done", ProjectStatus: "Completed" }),
    row({ ProjectId: 3, ProjectName: "Zeta", ComputedHealthRag: "Red" }),
    row({ ProjectId: 4, ProjectName: "Dropped", ProjectStatus: " cancelled " }),
    row({ ProjectId: 5, ProjectName: "Alpha", ComputedHealthRag: "Green", ProjectStatus: null }),
  ];

  it("leaves out finished projects and puts the worst health first, then by name", () => {
    expect(panelProjects(rows).map((r) => r.ProjectName)).toEqual(["Zeta", "Alpha", "Beta"]);
  });

  it("counts no finished project in any of the tiles", () => {
    const kpis = portfolioKpis(
      [
        row(),
        row({
          ProjectStatus: "Completed",
          ComputedHealthRag: "Red",
          NextMilestoneDate: new Date("2026-12-11"),
          MixedCurrency: true,
        }),
      ],
      new Date("2026-12-10T00:00:00Z"),
    );
    expect(kpis).toMatchObject({
      activeProjects: 1,
      amberOrRed: 0,
      milestonesSoon: 1,
      highRisks: 3,
      budget: 1000,
      spent: 250,
      mixedCurrencies: false,
    });
  });

  it("wraps at both ends", () => {
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });

  it("follows the shown project when the list is reordered, and holds its place when it goes", () => {
    const list = [{ ProjectId: 7 }, { ProjectId: 8 }, { ProjectId: 9 }];
    expect(positionOf(list, { id: 9, index: 0 })).toBe(2);
    expect(positionOf(list, { id: 99, index: 1 })).toBe(1);
    expect(positionOf(list, { id: 99, index: 5 })).toBe(2);
    expect(positionOf([], { id: 99, index: 5 })).toBe(0);
  });

  it("takes only a long sideways swipe as a step", () => {
    expect(swipeStep(-60, 5)).toBe(1);
    expect(swipeStep(60, -5)).toBe(-1);
    expect(swipeStep(50, 0)).toBe(0);
    expect(swipeStep(80, 90)).toBe(0);
  });
});

describe("the clock", () => {
  const running: ClockInputs = { playing: true, held: false, visible: true, dialogOpen: false };

  it.each<[string, Partial<ClockInputs>]>([
    ["paused", { playing: false }],
    ["being looked at", { held: true }],
    ["in a hidden tab", { visible: false }],
    ["behind another dialog", { dialogOpen: true }],
  ])("does not run while %s, and starts the time again", (_, change) => {
    expect(shouldTick({ ...running, ...change })).toBe(false);
    expect(advanceClock(7, { ...running, ...change })).toEqual({ elapsed: 0, step: false });
  });

  it("moves on after ten ticks, not before", () => {
    let elapsed = 0;
    const steps: boolean[] = [];
    for (let i = 0; i < TICKS_PER_PROJECT; i++) {
      const tick = advanceClock(elapsed, running);
      elapsed = tick.elapsed;
      steps.push(tick.step);
    }
    expect(steps).toEqual([...Array(9).fill(false), true]);
    expect(elapsed).toBe(0);
  });
});

describe("the remembered choice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("starts paused and shown, also from a value it cannot read", () => {
    for (const stored of [null, "", "not json", "null", '{"play":"yes"}']) {
      expect(panelChoiceOf(stored)).toEqual({ play: false, hidden: false });
    }
    expect(panelChoiceOf('{"play":true,"hidden":true}')).toEqual({ play: true, hidden: true });
  });

  it("lasts until reload when storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("window", { localStorage: { getItem: blocked, setItem: blocked } });
    vi.resetModules();
    const state = await import("../project-panel-state");
    expect(state.panelChoice()).toEqual({ play: false, hidden: false });
    state.savePanelChoice({ hidden: true });
    expect(state.panelChoice()).toEqual({ play: false, hidden: true });
  });

  it("marks a hidden panel before first paint, and survives blocked storage", () => {
    const run = (getItem: () => string | null) => {
      const setAttribute = vi.fn();
      new Function("localStorage", "document", projectPanelInitScript)(
        { getItem },
        { documentElement: { setAttribute } },
      );
      return setAttribute.mock.calls;
    };
    expect(run(() => '{"hidden":true}')).toEqual([["data-project-panel", "hidden"]]);
    expect(run(() => null)).toEqual([]);
    expect(
      run(() => {
        throw new Error("blocked");
      }),
    ).toEqual([]);
  });
});

describe("one project's card", () => {
  it("shows each figure and links it to its module", () => {
    const html = card(row(), {
      open: 2,
      overdue: 1,
      next: [{ id: 4, title: "Order the beds", href: "/projects/1/todos?id=30" }],
    });
    for (const part of ["deliverables", "risks-issues", "meetings", "financials"]) {
      expect(html).toContain(`href="/projects/1/${part}"`);
    }
    expect(html).toContain('href="/projects/1/governance/reports/9"');
    expect(html).toContain("2 items · 1 milestone<");
    expect(html).toContain("€ 250 of € 1,000 (25%)");
    expect(html).toContain("Go live");
    expect(html).toContain("2026-12-20");
    expect(html).toContain(M.work(2, 1));
    expect(html).toContain('href="/projects/1/todos?id=30"');
  });

  it("gives a dash and no link for what the reader may not see", () => {
    const html = card(hiddenRow(), null);
    expect(html.match(new RegExp(M.notAvailable, "g"))).toHaveLength(7);
    for (const part of ["deliverables", "risks-issues", "meetings", "financials", "governance"]) {
      expect(html).not.toContain(`/projects/1/${part}`);
    }
    expect(html).toContain(M.noReport);
    expect(html).not.toContain(M.noItems);
    expect(html).not.toContain(M.noBudget);
    expect(html).not.toContain(">0<");
  });

  it("says what is empty rather than hidden", () => {
    const html = card(
      row({
        WeightedProgressPct: null,
        NextMilestoneName: null,
        AuthorisedBudget: null,
        BurnPct: null,
      }),
    );
    expect(html).toContain(M.noItems);
    expect(html).toContain(M.noMilestone);
    expect(html).toContain(M.noBudget);
    expect(html).toContain(M.noWork);
  });

  it("gives the budget alone when spending is hidden, and no total across currencies", () => {
    const budgetOnly = card(row({ BurnPct: null, ActualSpent: null }));
    expect(budgetOnly).toContain("€ 1,000");
    expect(budgetOnly).not.toContain(" of € 1,000");
    expect(card(row({ MixedCurrency: true }))).toContain("Mixed currencies");
  });

  it("draws stored names as text, never as markup", () => {
    const html = card(
      row({
        ProjectName: "<img src=x onerror=alert(1)>",
        ProjectManager: "<script>alert(2)</script>",
      }),
      {
        open: 1,
        overdue: 0,
        next: [{ id: 1, title: "<b>bold</b>", href: "/projects/1/todos?id=1" }],
      },
    );
    expect(html).not.toMatch(/<img|<script|<b>/i);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("the panel", () => {
  it("starts paused at the first of the open projects", () => {
    const html = panel([row(), row({ ProjectId: 2, ProjectName: "Borealis" })]);
    expect(html).toContain(M.position(1, 2));
    expect(html).toContain(M.play);
    expect(html).not.toContain(`>${M.pause}<`);
    expect(html).toContain(M.previous);
    expect(html).toContain(M.next);
  });

  it("has nothing to move between with one project", () => {
    const html = panel([row()]);
    expect(html).not.toContain(M.previous);
    expect(html).not.toContain(M.play);
    expect(html).not.toContain("panel-position");
    expect(html).toContain(M.expandLabel);
  });

  it("says so when every project is finished", () => {
    const html = panel([row({ ProjectStatus: "Completed" })]);
    expect(html).toContain(M.empty);
    expect(html).not.toContain("panel-project");
  });
});

describe("the lists beside the figures", () => {
  const open = row({ ProjectId: 21, ProjectName: "Harbour" });
  const done = row({ ProjectId: 22, ProjectName: "Old depot", ProjectStatus: "Completed" });
  const dropped = row({ ProjectId: 23, ProjectName: "Ferry", ProjectStatus: "Cancelled" });

  const strip = (rows: PortfolioProjectRow[]) =>
    renderToStaticMarkup(
      React.createElement(
        LiveAnnouncer,
        null,
        React.createElement(PortfolioHealthStrip, { rows, today: "2026-12-10" }),
      ),
    );
  const report = (rows: PortfolioProjectRow[]) =>
    renderToStaticMarkup(React.createElement(PortfolioHealthView, { rows, today: "2026-12-10" }));

  it("lists the open projects, and the finished ones only when asked", () => {
    expect(listedProjects([open, done, dropped], false)).toEqual([open]);
    expect(listedProjects([open, done, dropped], true)).toEqual([open, done, dropped]);
  });

  it("keeps finished projects out of the watchlist", () => {
    const html = strip([open, done, dropped]);
    expect(html).toContain('href="/projects/21"');
    expect(html).not.toContain('href="/projects/22"');
    expect(html).not.toContain('href="/projects/23"');
  });

  it("says there is nothing open, not that a filter hid it", () => {
    const html = strip([done]);
    expect(html).toContain(governance.portfolio.noOpen);
    expect(html).not.toContain(governance.portfolio.emptyFiltered);
    expect(report([done])).toContain(governance.portfolio.noOpen);
  });

  it("starts the report on open projects, with the box for the rest unticked", () => {
    const html = report([open, done]);
    expect(html).toContain('href="/projects/21"');
    expect(html).not.toContain('href="/projects/22"');
    expect(html).toContain(governance.portfolioHub.showFinished);
    expect(html).not.toMatch(/data-testid="show-finished"[^>]*checked|checked=""/);
  });

  it("offers no box when no project is finished", () => {
    expect(report([open])).not.toContain(governance.portfolioHub.showFinished);
  });

  it("names a finished project's status under its name, and nothing under an open one", () => {
    const table = (of: PortfolioProjectRow) =>
      renderToStaticMarkup(
        React.createElement(PortfolioTable, { rows: [of], caption: "c", testId: "t" }),
      );
    expect(table(done)).toContain(">Completed</span>");
    expect(table(dropped)).toContain(">Cancelled</span>");
    expect(table(open)).not.toContain(">In progress</span>");
  });
});

describe("the large view", () => {
  const large = renderToStaticMarkup(
    React.createElement(ProjectPanelCard, { row: row(), work: undefined, large: true }),
  );

  it("fills the height from the wide breakpoint only, in bigger type", () => {
    expect(large).toContain("lg:grow lg:auto-rows-fr");
    expect(large).toContain("text-[1.75rem]");
    expect(large).toContain("text-[1.25rem]");
    const small = card(row());
    expect(small).not.toContain("lg:grow");
    expect(small).not.toContain("rem]");
  });

  it("gives every clamped name a title with the whole of it", () => {
    const html = card(row({ NextMilestoneName: "Hand over the keys" }), {
      open: 1,
      overdue: 0,
      next: [{ id: 1, title: "Order the beds", href: "/projects/1/todos?id=1" }],
    });
    for (const text of ["Apollo", "Hand over the keys", "Order the beds"]) {
      expect(html).toContain(`title="${text}"`);
    }
  });
});
