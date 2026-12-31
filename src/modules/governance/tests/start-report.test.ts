import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/lib/auth/provider", () => {
  const session = { userId: 7, username: "pm", role: "Admin" };
  return {
    auth: {
      getSession: () => Promise.resolve(session),
      requireSession: () => Promise.resolve(session),
    },
  };
});
vi.mock("@/modules/projects/repository/projects", () => ({
  getProjectById: () => Promise.resolve({ GovernanceMode: "Hybrid" }),
}));
vi.mock("../repository/report-sources", () => ({
  gatherReportSources: () => Promise.resolve({}),
}));
vi.mock("../domain/report-prefill", () => ({
  buildReportDraftFromRegisters: () => ({}),
}));

const getProjectHealthSummary = vi.fn();
vi.mock("../repository/portfolio-health", () => ({
  getProjectHealthSummary: (...args: unknown[]) => getProjectHealthSummary(...args) as unknown,
  listHealthCauses: vi.fn(),
}));

const createGovernanceReport = vi.fn();
vi.mock("../repository/reports", () => ({
  createGovernanceReport: (...args: unknown[]) => createGovernanceReport(...args) as unknown,
}));

import { governance } from "@/lib/messages/governance";
import { reportTypesFor } from "../schemas/report";
import { startGovernanceReportAction } from "../actions";

const start = (visibilityScope?: "Shared" | "Internal", overallRag?: "Green" | "Red") =>
  startGovernanceReportAction({
    projectId: 3,
    reportType: reportTypesFor("Hybrid")[0]!,
    title: "Status",
    reportDate: "2026-12-31",
    visibilityScope,
    overallRag,
  });

beforeEach(() => {
  getProjectHealthSummary
    .mockReset()
    .mockResolvedValue({ ComputedHealthRag: "Amber", RegisterHealthRag: "Amber" });
  createGovernanceReport.mockReset().mockResolvedValue({ reportId: 1 });
});

describe("starting a report", () => {
  it("takes the project's own health", async () => {
    expect((await start()).ok).toBe(true);
    expect(createGovernanceReport.mock.calls[0]![0]).toMatchObject({ overallRag: "Amber" });
  });

  it("does not carry an earlier report's colour into a new one", async () => {
    getProjectHealthSummary.mockResolvedValue({
      ComputedHealthRag: "Red",
      RegisterHealthRag: "Green",
    });
    expect((await start()).ok).toBe(true);
    expect(createGovernanceReport.mock.calls[0]![0]).toMatchObject({ overallRag: "Green" });
  });

  it("asks for the status when only an earlier report rates the project", async () => {
    getProjectHealthSummary.mockResolvedValue({
      ComputedHealthRag: "Red",
      RegisterHealthRag: null,
    });
    expect(await start()).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(createGovernanceReport).not.toHaveBeenCalled();
  });

  it("leaves Internal items out of the colour of a shared report", async () => {
    await start("Shared");
    await start("Internal");
    expect(getProjectHealthSummary.mock.calls.map((call) => call[2])).toEqual([
      { sharedOnly: true },
      { sharedOnly: false },
    ]);
  });

  it("creates nothing when the health lookup fails", async () => {
    getProjectHealthSummary.mockRejectedValue(new Error("down"));
    expect((await start()).ok).toBe(false);
    expect(createGovernanceReport).not.toHaveBeenCalled();
  });

  it("asks for the status when the project is not rated", async () => {
    getProjectHealthSummary.mockResolvedValue({ ComputedHealthRag: null, RegisterHealthRag: null });
    expect(await start()).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", message: governance.reports.notRatedChoose },
    });
    expect(createGovernanceReport).not.toHaveBeenCalled();
  });

  it("takes the status the author chose", async () => {
    getProjectHealthSummary.mockResolvedValue({ ComputedHealthRag: null, RegisterHealthRag: null });
    expect((await start("Shared", "Red")).ok).toBe(true);
    expect(createGovernanceReport.mock.calls[0]![0]).toMatchObject({ overallRag: "Red" });
  });
});
