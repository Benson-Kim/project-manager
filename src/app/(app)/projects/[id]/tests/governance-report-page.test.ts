import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testReport, testSettings } from "@/modules/governance/tests/report-fixture";

const mocks = vi.hoisted(() => ({
  project: vi.fn(),
  report: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/auth/provider", () => ({
  auth: { requireSession: async () => ({ userId: 7 }) },
}));
vi.mock("../get-project", () => ({ getProjectCached: mocks.project }));
vi.mock("@/modules/governance/repository/reports", () => ({ getGovernanceReport: mocks.report }));
vi.mock("@/modules/governance/repository/governance-settings", () => ({
  getGovernanceSettings: async () => testSettings,
}));
vi.mock("@/modules/projects/repository/project-access", () => ({
  getProjectPermissions: async () => () => true,
}));
vi.mock("@/modules/governance/components/governance-report-editor", () => ({
  GovernanceReportEditor: () => null,
}));

import GovernanceReportPage from "../governance/reports/[reportId]/page";

type Editor = ReactElement<{ canEdit: boolean }>;

async function open(mode: string, reportType: string, releaseState: string) {
  const report = testReport("PSR");
  mocks.project.mockResolvedValue({ GovernanceMode: mode });
  mocks.report.mockResolvedValue({
    report: { ...report, projectId: 2, reportType, releaseState },
    revisions: [],
    approvals: [],
    distribution: [],
  });
  const page = (await GovernanceReportPage({
    params: Promise.resolve({ id: "2", reportId: "5" }),
  })) as ReactElement<{ children: ReactElement<{ children: Editor }> }>;
  return page.props.children.props.children.props.canEdit;
}

describe("a report of a type the project no longer issues", () => {
  beforeEach(() => {
    mocks.notFound.mockClear();
  });

  it("opens to be read once final, with nothing to edit", async () => {
    expect(await open("Standard", "HGR", "Final")).toBe(false);
  });

  it("is not there while still a draft", async () => {
    await expect(open("Standard", "HGR", "Draft")).rejects.toThrow("not found");
  });

  it("leaves the types the project issues as they were", async () => {
    expect(await open("PRINCE2", "HGR", "Final")).toBe(true);
    expect(await open("Standard", "PSR", "Draft")).toBe(true);
  });
});
