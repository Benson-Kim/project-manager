import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/reports",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../actions", () => ({
  createLessonAction: vi.fn(),
}));

import { LiveAnnouncer } from "@/components/ui/announcer";
import type { PortfolioProjectRow } from "../../schemas/portfolio";
import { messages } from "@/lib/messages";
import {
  filterByRag,
  formatAmount,
  formatAmountIn,
  formatPct,
  isWithinDays,
  matchesProject,
  parsePortfolioSort,
  parseRagFilter,
  portfolioKpis,
  projectRag,
  sortPortfolio,
} from "../portfolio-health";
import { PortfolioHealthStrip, PortfolioKpiTiles } from "../portfolio-health-strip";
import { ProjectHealthBadges } from "../project-health-badges";
import { RagPill } from "../rag-pill";
import { parseReportTab, reportTabHref, REPORT_TABS } from "../report-tabs";
import {
  governanceReportDownloadHref,
  governanceReportHref,
  governanceReportsHref,
} from "../report-links";

function row(overrides: Partial<PortfolioProjectRow> = {}): PortfolioProjectRow {
  return {
    ProjectId: 1,
    ProjectName: "Apollo",
    GovernanceMode: "Standard",
    WeightedProgressPct: 40,
    OverdueDeliverablesCount: 0,
    NextMilestoneName: null,
    NextMilestoneDate: null,
    OpenHighRisksCount: 0,
    OpenActionsCount: 0,
    AuthorisedBudget: null,
    CommittedAmount: null,
    ActualSpent: null,
    BurnPct: null,
    LatestReportRag: null,
    ComputedHealthRag: "Green",
    ...overrides,
  } as PortfolioProjectRow;
}

const today = new Date("2026-12-10T00:00:00Z");

describe("portfolio figures", () => {
  it("counts projects, amber or red health, milestones in the next 14 days and high risks", () => {
    const rows = [
      row({ ProjectId: 1, ComputedHealthRag: "Red", NextMilestoneDate: new Date("2026-12-10") }),
      row({ ProjectId: 2, ComputedHealthRag: "Amber", NextMilestoneDate: new Date("2026-12-24") }),
      row({ ProjectId: 3, ComputedHealthRag: "Green", NextMilestoneDate: new Date("2026-12-25") }),
      row({ ProjectId: 4, ComputedHealthRag: "Green", OpenHighRisksCount: 3 }),
    ];
    const kpis = portfolioKpis(rows, today);
    expect(kpis.activeProjects).toBe(4);
    expect(kpis.amberOrRed).toBe(2);
    expect(kpis.milestonesSoon).toBe(2);
    expect(kpis.highRisks).toBe(3);
  });

  it("burn is spent over authorised budget, leaving out projects whose money is hidden", () => {
    const rows = [
      row({ AuthorisedBudget: 1000, ActualSpent: 250, BurnPct: 25 }),
      row({ AuthorisedBudget: 1000, ActualSpent: 650, BurnPct: 65 }),
      row({ AuthorisedBudget: null, ActualSpent: 5000 }),
      row({ AuthorisedBudget: null, ActualSpent: null }),
    ];
    const kpis = portfolioKpis(rows, today);
    expect(kpis.budget).toBe(2000);
    expect(kpis.spent).toBe(900);
    expect(kpis.burnPct).toBe(45);
  });

  it("no readable budget anywhere is unknown, never 0%", () => {
    const kpis = portfolioKpis([row(), row()], today);
    expect(kpis.budget).toBeNull();
    expect(kpis.burnPct).toBeNull();
    expect(portfolioKpis([], today).highRisks).toBeNull();
  });

  it("adds money up per currency and gives no portfolio total across currencies", () => {
    const rows = [
      row({ CurrencyCode: "CAD", AuthorisedBudget: 1000, ActualSpent: 250, BurnPct: 25 }),
      row({ CurrencyCode: "USD", AuthorisedBudget: 500, ActualSpent: 100, BurnPct: 20 }),
      row({ CurrencyCode: "CAD", AuthorisedBudget: 1000, ActualSpent: 250, BurnPct: 25 }),
    ];
    const kpis = portfolioKpis(rows, today);
    expect(kpis).toMatchObject({
      mixedCurrencies: true,
      currency: null,
      spent: null,
      budget: null,
      burnPct: null,
    });
    expect(kpis.byCurrency).toEqual([
      { currency: "CAD", spent: 500, budget: 2000, burnPct: 25 },
      { currency: "USD", spent: 100, budget: 500, burnPct: 20 },
    ]);
    const html = renderToStaticMarkup(
      React.createElement(PortfolioKpiTiles, { rows, today: "2026-12-10" }),
    );
    expect(html).toContain(messages.financialControl.mixedCurrencies);
    expect(html).toContain("USD 20% · 100 of 500");
    expect(html).toContain("CAD 25% · 500 of 2,000");
  });

  it("a project whose own budgets are in several currencies makes the portfolio mixed", () => {
    const kpis = portfolioKpis(
      [
        row({ CurrencyCode: "CAD", AuthorisedBudget: 1000, ActualSpent: 250, BurnPct: 25 }),
        row({ MixedCurrency: true }),
      ],
      today,
    );
    expect(kpis.mixedCurrencies).toBe(true);
    expect(kpis.burnPct).toBeNull();
    const single = portfolioKpis(
      [row({ CurrencyCode: "CAD", AuthorisedBudget: 10, ActualSpent: 5, BurnPct: 50 })],
      today,
    );
    expect(single).toMatchObject({ mixedCurrencies: false, currency: "CAD", burnPct: 50 });
    expect(formatAmountIn(1234, "EUR")).toBe("€ 1,234");
    expect(formatAmountIn(1234, "")).toBe("1,234");
    expect(formatAmountIn(null, "EUR")).toBe("—");
    expect(
      renderToStaticMarkup(
        React.createElement(ProjectHealthBadges, {
          row: row({ MixedCurrency: true, BurnPct: null }),
        }),
      ),
    ).toContain(messages.financialControl.mixedCurrencies);
  });

  it("the milestone window runs by calendar day from today, past days excluded", () => {
    expect(isWithinDays(new Date("2026-12-09"), today, 14)).toBe(false);
    expect(isWithinDays(new Date("2026-12-10T23:00:00Z"), today, 14)).toBe(true);
    expect(isWithinDays(new Date("2026-12-24"), today, 14)).toBe(true);
    expect(isWithinDays(new Date("2026-12-25"), today, 14)).toBe(false);
    expect(isWithinDays(null, today, 14)).toBe(false);
  });
});

describe("watchlist filters and sorting", () => {
  const rows = [
    row({ ProjectId: 1, ProjectName: "Beta", ComputedHealthRag: "Green", BurnPct: 20 }),
    row({ ProjectId: 2, ProjectName: "Alpha", ComputedHealthRag: "Red", BurnPct: null }),
    row({ ProjectId: 3, ProjectName: "Gamma", ComputedHealthRag: "Amber", BurnPct: 95 }),
    row({ ProjectId: 4, ProjectName: "Delta", ComputedHealthRag: null, BurnPct: 50 }),
  ];

  it("a project's health is the server's computed health", () => {
    expect(projectRag(rows[1]!)).toBe("Red");
    expect(projectRag(rows[3]!)).toBeNull();
  });

  it("filters by one colour or shows all", () => {
    expect(filterByRag(rows, "Red").map((r) => r.ProjectId)).toEqual([2]);
    expect(filterByRag(rows, "All")).toHaveLength(4);
    expect(filterByRag(rows, "Green").map((r) => r.ProjectId)).toEqual([1]);
    expect(filterByRag(rows, "Amber").map((r) => r.ProjectId)).toEqual([3]);
    expect(parseRagFilter("Amber")).toBe("Amber");
    expect(parseRagFilter("Purple")).toBe("All");
    expect(parseRagFilter(null)).toBe("All");
  });

  it("sorts worst health first, unknown last, then by name", () => {
    expect(sortPortfolio(rows, "health").map((r) => r.ProjectName)).toEqual([
      "Alpha",
      "Gamma",
      "Beta",
      "Delta",
    ]);
  });

  it("does not count a project that is not rated as amber or red", () => {
    const kpis = portfolioKpis(rows, new Date("2026-12-10"));
    expect(kpis.amberOrRed).toBe(2);
    expect(kpis.activeProjects).toBe(4);
  });

  it("sorts burn highest first with unknown values last", () => {
    expect(sortPortfolio(rows, "burn").map((r) => r.ProjectName)).toEqual([
      "Gamma",
      "Delta",
      "Beta",
      "Alpha",
    ]);
    expect(parsePortfolioSort("burn")).toBe("burn");
    expect(parsePortfolioSort("drop table")).toBe("health");
  });

  it("matches project names without regard to case", () => {
    expect(matchesProject(rows[0]!, "bet")).toBe(true);
    expect(matchesProject(rows[0]!, "  ")).toBe(true);
    expect(matchesProject(rows[0]!, "zeta")).toBe(false);
  });

  it("formats amounts and percentages the same way everywhere, with a dash for unknown", () => {
    expect(formatAmount(1234567.4)).toBe("1,234,567");
    expect(formatAmount(null)).toBe("—");
    expect(formatPct(45.6)).toBe("46%");
    expect(formatPct(undefined)).toBe("—");
  });
});

describe("health markup", () => {
  it("a RAG pill always says its colour in words", () => {
    const html = renderToStaticMarkup(React.createElement(RagPill, { rag: "Amber" }));
    expect(html).toContain("Amber");
    expect(html).toContain('data-rag="Amber"');
    expect(renderToStaticMarkup(React.createElement(RagPill, { rag: null }))).toContain(
      "Not rated yet",
    );
  });

  it("a project missing from the summary says it is not tracked instead of showing zeros", () => {
    const html = renderToStaticMarkup(React.createElement(ProjectHealthBadges, { row: undefined }));
    expect(html).toContain("Not tracked");
    expect(html).not.toContain("0%");
  });

  it("the dashboard strip links each watchlist project to its overview", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        LiveAnnouncer,
        null,
        React.createElement(PortfolioHealthStrip, {
          rows: [row({ ProjectId: 12, ProjectName: "Apollo", ComputedHealthRag: "Red" })],
          today: "2026-12-10",
        }),
      ),
    );
    expect(html).toContain('href="/projects/12"');
    expect(html).toContain("Portfolio health");
    expect(html).toContain('data-testid="kpi-amber-red"');
  });

  it("the strip stays out of the way when no project is readable, and says so when loading failed", () => {
    expect(
      renderToStaticMarkup(
        React.createElement(PortfolioHealthStrip, { rows: [], today: "2026-12-10" }),
      ),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        React.createElement(PortfolioHealthStrip, { rows: null, today: "2026-12-10" }),
      ),
    ).toContain("could not be loaded");
  });
});

describe("report addresses", () => {
  it("each /reports view has its own address, and unknown views open the first", () => {
    expect(REPORT_TABS.map((t) => t.key)).toEqual([
      "health",
      "reports",
      "capacity",
      "stages",
      "approvals",
    ]);
    expect(parseReportTab("capacity")).toBe("capacity");
    expect(parseReportTab(["approvals", "x"])).toBe("approvals");
    expect(parseReportTab("nope")).toBe("health");
    expect(parseReportTab(undefined)).toBe("health");
    expect(reportTabHref("health")).toBe("/reports");
    expect(reportTabHref("capacity")).toBe("/reports?tab=capacity");
  });

  it("governance report links are built in one place", () => {
    expect(governanceReportsHref(2)).toBe("/projects/2/governance/reports");
    expect(governanceReportHref(2, 40)).toBe("/projects/2/governance/reports/40");
    expect(governanceReportDownloadHref(2, 40, "pdf")).toBe(
      "/api/projects/2/governance/reports/40/pdf",
    );
  });
});
