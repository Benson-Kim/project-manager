import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, DatabaseUnavailableError } from "@/lib/errors";
import { REPORT_TYPES } from "../schemas/report";
import { testReport, testSettings } from "./report-fixture";

const repos = vi.hoisted(() => ({
  getGovernanceReport: vi.fn(),
  getGovernanceSettings: vi.fn(),
}));

vi.mock("../repository/reports", () => ({
  getGovernanceReport: repos.getGovernanceReport,
}));
vi.mock("../repository/governance-settings", () => ({
  getGovernanceSettings: repos.getGovernanceSettings,
}));

import {
  governanceReportDocxRoute,
  governanceReportPdfRoute,
  parseRouteId,
  refuseUnauthenticated,
} from "../exports/report-route";

const session = {
  userId: 7,
  username: "pm",
  displayName: "PM",
  role: "User" as const,
  mustChangePassword: false,
};
const request = new Request("http://localhost/api/projects/2/governance/reports/5/pdf");

describe("governance report download routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    repos.getGovernanceSettings.mockResolvedValue(testSettings);
  });

  it("validates 32-bit positive integer route ids", () => {
    expect(parseRouteId("42")).toBe(42);
    expect(parseRouteId("0")).toBeNull();
    expect(parseRouteId("-1")).toBeNull();
    expect(parseRouteId("abc")).toBeNull();
    expect(parseRouteId("9999999999")).toBeNull();
  });

  it("returns 401 with no-store on unauthenticated requests", async () => {
    const res = refuseUnauthenticated(request);
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 404 for invalid ids, missing/forbidden rows, or cross-project mismatch", async () => {
    const bad = await governanceReportPdfRoute(request, session, {
      params: Promise.resolve({ id: "0", reportId: "5" }),
    });
    expect(bad.status).toBe(404);

    repos.getGovernanceReport.mockRejectedValueOnce(new AppError("FORBIDDEN_ROW", "denied"));
    const forbidden = await governanceReportPdfRoute(request, session, {
      params: Promise.resolve({ id: "2", reportId: "5" }),
    });
    expect(forbidden.status).toBe(404);

    const fixture = testReport(REPORT_TYPES[0], { projectId: 99 });
    repos.getGovernanceReport.mockResolvedValueOnce({
      report: fixture,
      revisions: [],
      approvals: [],
      distribution: [],
    });
    const wrongProject = await governanceReportDocxRoute(request, session, {
      params: Promise.resolve({ id: "2", reportId: String(fixture.reportId) }),
    });
    expect(wrongProject.status).toBe(404);
  });

  it("propagates database outages as HTTP 503 instead of masking as 404", async () => {
    repos.getGovernanceReport.mockRejectedValueOnce(new DatabaseUnavailableError());
    const res = await governanceReportPdfRoute(request, session, {
      params: Promise.resolve({ id: "2", reportId: "5" }),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("streams PDF and DOCX downloads with strict security headers", async () => {
    const fixture = testReport(REPORT_TYPES[0], { projectId: 2 });
    const bundle = {
      report: fixture,
      revisions: [],
      approvals: [],
      distribution: [],
    };
    repos.getGovernanceReport.mockResolvedValue(bundle);

    const pdf = await governanceReportPdfRoute(request, session, {
      params: Promise.resolve({ id: "2", reportId: String(fixture.reportId) }),
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdf.headers.get("Cache-Control")).toBe("no-store");
    expect(pdf.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(pdf.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
    expect((await pdf.arrayBuffer()).byteLength).toBeGreaterThan(100);

    const docx = await governanceReportDocxRoute(request, session, {
      params: Promise.resolve({ id: "2", reportId: String(fixture.reportId) }),
    });
    expect(docx.status).toBe(200);
    expect(docx.headers.get("Content-Type")).toContain("wordprocessingml.document");
    expect((await docx.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });
});
