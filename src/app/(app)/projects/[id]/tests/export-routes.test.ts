import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const getSession = vi.fn();
vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: () => getSession() },
}));

const logRefusal = vi.fn();
vi.mock("@/lib/refusal-log", () => ({
  logRefusal: (...args: unknown[]) => logRefusal(...args),
}));

const getFinancialSheet = vi.fn();
const exportProjectSheets = vi.fn();
vi.mock("@/modules/financials/repository/financials", () => ({
  getFinancialSheet: (...args: unknown[]) => getFinancialSheet(...args),
  exportProjectSheets: (...args: unknown[]) => exportProjectSheets(...args),
}));

vi.mock("@/modules/financials/calc/report", () => ({
  financialReport: () => ({ title: "Budget", sections: [] }),
}));
vi.mock("@/modules/financials/calc/report-pdf", () => ({
  financialPdf: () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
}));
vi.mock("@/modules/financials/calc/export", () => ({
  financialCsvRows: () => [["Col"], ["Val"]],
  projectCsvRows: () => [["Col"], ["Val"]],
}));

const getProjectById = vi.fn();
vi.mock("@/modules/projects/repository/projects", () => ({
  getProjectById: (...args: unknown[]) => getProjectById(...args),
}));

const getProjectPermissions = vi.fn();
vi.mock("@/modules/projects/repository/project-access", () => ({
  getProjectPermissions: (...args: unknown[]) => getProjectPermissions(...args),
}));

const listRequirementsForExport = vi.fn();
vi.mock("@/modules/requirements/repository/requirements", () => ({
  listRequirementsForExport: (...args: unknown[]) => listRequirementsForExport(...args),
}));
vi.mock("@/modules/requirements/export", () => ({
  requirementCsvRows: () => [["Req"], ["R1"]],
  requirementPdf: () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
}));

const listStakeholdersForExport = vi.fn();
vi.mock("@/modules/stakeholders/repository/stakeholders", () => ({
  listStakeholdersForExport: (...args: unknown[]) => listStakeholdersForExport(...args),
}));
vi.mock("@/modules/stakeholders/export", () => ({
  stakeholderCsvRows: () => [["Name"], ["Alice"]],
}));

vi.mock("@/lib/viewer-day", () => ({
  viewerToday: async () => "2026-12-09",
}));

import { GET as financialPdfGet } from "../financials/[financialId]/pdf/route";
import { GET as financialCsvGet } from "../financials/[financialId]/export/route";
import { GET as projectFinancialsCsvGet } from "../financials/export/route";
import { GET as requirementsPdfGet } from "../requirements/pdf/route";
import { GET as requirementsCsvGet } from "../requirements/export/route";
import { GET as stakeholdersCsvGet } from "../stakeholders/export/route";

describe("project export and PDF routes security headers & failure handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    getSession.mockResolvedValue({ userId: 7, role: "User" });
    getFinancialSheet.mockResolvedValue({
      financial: { id: 10, projectId: 2, title: "Main" },
      lines: [],
      transactions: [],
      documents: [],
    });
    exportProjectSheets.mockResolvedValue([
      {
        financial: { id: 10, projectId: 2, title: "Main" },
        lines: [],
        transactions: [],
        documents: [],
      },
    ]);
    getProjectById.mockResolvedValue({ ProjectId: 2, Name: "Apollo" });
    getProjectPermissions.mockResolvedValue(() => true);
    listRequirementsForExport.mockResolvedValue([]);
    listStakeholdersForExport.mockResolvedValue([]);
  });

  const cases: { name: string; run: () => Promise<Response>; fail: () => void }[] = [
    {
      name: "financials PDF",
      run: () =>
        financialPdfGet(new Request("http://localhost/projects/2/financials/10/pdf"), {
          params: Promise.resolve({ id: "2", financialId: "10" }),
        }),
      fail: () => getFinancialSheet.mockRejectedValueOnce(new Error("db secret boom")),
    },
    {
      name: "financial CSV",
      run: () =>
        financialCsvGet(new Request("http://localhost/projects/2/financials/10/export"), {
          params: Promise.resolve({ id: "2", financialId: "10" }),
        }),
      fail: () => getFinancialSheet.mockRejectedValueOnce(new Error("db secret boom")),
    },
    {
      name: "project financials CSV",
      run: () =>
        projectFinancialsCsvGet(new Request("http://localhost/projects/2/financials/export"), {
          params: Promise.resolve({ id: "2" }),
        }),
      fail: () => exportProjectSheets.mockRejectedValueOnce(new Error("db secret boom")),
    },
    {
      name: "requirements PDF",
      run: () =>
        requirementsPdfGet(new Request("http://localhost/projects/2/requirements/pdf"), {
          params: Promise.resolve({ id: "2" }),
        }),
      fail: () => listRequirementsForExport.mockRejectedValueOnce(new Error("db secret boom")),
    },
    {
      name: "requirements CSV",
      run: () =>
        requirementsCsvGet(new Request("http://localhost/projects/2/requirements/export"), {
          params: Promise.resolve({ id: "2" }),
        }),
      fail: () => listRequirementsForExport.mockRejectedValueOnce(new Error("db secret boom")),
    },
    {
      name: "stakeholders CSV",
      run: () =>
        stakeholdersCsvGet(new Request("http://localhost/projects/2/stakeholders/export"), {
          params: Promise.resolve({ id: "2" }),
        }),
      fail: () => listStakeholdersForExport.mockRejectedValueOnce(new Error("db secret boom")),
    },
  ];

  it.each(cases)(
    "$name sends CORP, restrictive sandbox CSP, nosniff, and no-store",
    async ({ run }) => {
      const res = await run();
      expect(res.status).toBe(200);
      expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
      expect(res.headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      );
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it.each(cases)(
    "$name logs refusal on unauthenticated 401 and returns empty 500 on unexpected errors",
    async ({ run, fail }) => {
      getSession.mockResolvedValueOnce(null);
      const unauth = await run();
      expect(unauth.status).toBe(401);
      expect(logRefusal).toHaveBeenCalledWith("exports", "unauthenticated");

      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        fail();
        const errRes = await run();
        expect(errRes.status).toBe(500);
        expect(await errRes.text()).toBe("");
        expect(errSpy).toHaveBeenCalled();
      } finally {
        errSpy.mockRestore();
      }
    },
  );

  it.each(cases)("$name returns 404 when section read permission is denied", async ({ run }) => {
    getProjectPermissions.mockResolvedValueOnce(() => false);
    const res = await run();
    expect(res.status).toBe(404);
  });
});
