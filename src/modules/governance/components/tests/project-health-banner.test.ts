import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../health-causes", () => ({ HealthCauses: () => null }));

import { governance } from "@/lib/messages/governance";
import { ProjectHealthBanner } from "../project-health-banner";
import type { ProjectHealthSummary } from "../../schemas/portfolio";

const B = governance.banner;
const lines = [
  B.overBudget,
  B.highBurn(90),
  B.budgetDrift,
  B.onBudget,
  B.noBudget,
  B.noAuthorisedBudget,
];

function standing(fields: Partial<ProjectHealthSummary>) {
  const summary = {
    ProjectName: "Refit",
    CanReadFinancials: true,
    AuthorisedBudget: 5000,
    MixedCurrency: false,
    BurnPct: 50,
    HasBudgetDrift: false,
    ...fields,
  } as ProjectHealthSummary;
  const html = renderToStaticMarkup(
    createElement(ProjectHealthBanner, {
      projectId: 1,
      summary,
      canReadReports: false,
      canCreateReport: false,
    }),
  );
  return lines
    .filter((line) => html.includes(`>${line}<`))
    .sort((a, b) => html.indexOf(`>${a}<`) - html.indexOf(`>${b}<`));
}

describe("the overview's budget lines", () => {
  it.each([
    [{ BurnPct: 137, HasBudgetDrift: true }, [B.overBudget, B.budgetDrift]],
    [{ BurnPct: 95, HasBudgetDrift: true }, [B.highBurn(90), B.budgetDrift]],
    [{ BurnPct: 100.1 }, [B.overBudget]],
    [{ BurnPct: 100 }, [B.highBurn(90)]],
    [{ BurnPct: 90 }, [B.onBudget]],
    [{ BurnPct: 40, HasBudgetDrift: true }, [B.budgetDrift]],
    [{ BurnPct: null, HasBudgetDrift: true }, [B.budgetDrift]],
    [{ BurnPct: null }, []],
    [{ AuthorisedBudget: null, BurnPct: null }, [B.noBudget]],
    [{ AuthorisedBudget: null, BurnPct: null, CurrencyCode: null }, [B.noBudget]],
    [{ AuthorisedBudget: null, BurnPct: null, CurrencyCode: "" }, [B.noAuthorisedBudget]],
    [{ AuthorisedBudget: 0, BurnPct: null, CurrencyCode: "KES" }, [B.noAuthorisedBudget]],
    [{ AuthorisedBudget: null, BurnPct: null, MixedCurrency: true }, []],
  ])("for %j lists %j", (fields, expected) => {
    expect(standing(fields)).toEqual(expected);
  });

  it("says nothing about money to someone who may not read it", () => {
    expect(standing({ CanReadFinancials: false, BurnPct: 137, HasBudgetDrift: true })).toEqual([]);
  });
});
