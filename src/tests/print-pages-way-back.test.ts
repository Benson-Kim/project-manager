import { readdirSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Guardrail: print pages sit outside the app shell, with no menu, and the desktop app has no Back
 * button. Every one must render a link back to what it prints, in every state it can show.
 */
const slot = vi.hoisted(() => ({ allowed: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (href: string) => {
    throw new Error(`redirect ${href}`);
  },
}));
vi.mock("@/lib/auth/provider", () => ({
  auth: { requireSession: async () => ({ userId: 5 }) },
}));
vi.mock("@/lib/rate-limit", () => ({ takeUserSlot: () => ({ allowed: slot.allowed }) }));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/modules/meetings/actions/print-layout", () => ({
  setMeetingPrintLayoutAction: vi.fn(),
  createPrintTemplateAction: vi.fn(),
  updatePrintTemplateAction: vi.fn(),
  deletePrintTemplateAction: vi.fn(),
  setDefaultPrintTemplateAction: vi.fn(),
}));
vi.mock("@/lib/auth/rbac", () => ({ permissionCheck: () => () => true }));
vi.mock("@/modules/projects/repository/project-access", () => ({
  getProjectAccessInfo: async () => ({ level: "Manager" }),
  getProjectPermissions: async () => () => true,
}));
vi.mock("@/modules/projects/repository/projects", () => ({
  getProjectById: async () => ({ ProjectName: "Atlas" }),
}));
vi.mock("@/modules/meetings/repository/print-templates", () => ({
  listPrintTemplates: async () => [],
}));
vi.mock("@/modules/meetings/repository/meetings", async () => {
  const { workspace } = await import("@/modules/meetings/tests/print-fixtures");
  return { getMeetingWorkspace: async () => workspace() };
});
vi.mock("@/modules/governance/repository/governance-settings", async () => {
  const { testSettings } = await import("@/modules/governance/tests/report-fixture");
  return { getGovernanceSettings: async () => testSettings };
});
vi.mock("@/modules/governance/repository/reports", async () => {
  const f = await import("@/modules/governance/tests/report-fixture");
  return {
    getGovernanceReport: async () => ({
      report: f.testReport("HGR"),
      revisions: f.testRevisions,
      approvals: f.testApprovals,
      distribution: f.testDistribution,
    }),
  };
});
vi.mock("@/modules/notes/repository/notes", () => ({
  getNoteWorkspace: async (noteId: number) => ({
    note: { NoteId: noteId, ProjectId: noteId === 12 ? 3 : null, Title: "Field notes" },
    sections: [],
    tabs: [],
  }),
}));

import { PROJECT, workspace } from "@/modules/meetings/tests/print-fixtures";
import GovernanceReportPrint from "@/app/(print)/projects/[id]/governance/reports/[reportId]/print/page";
import MinutesPrint from "@/app/(print)/projects/[id]/meetings/[meetingId]/print/page";
import ProjectNotePrint from "@/app/(print)/projects/[id]/notes/[noteId]/print/page";
import SharedNotePrint from "@/app/(print)/notes/[noteId]/print/page";

const meetingId = workspace().meeting.MeetingId;

const PAGES: Record<string, { back: string; render: () => Promise<ReactElement> }> = {
  "projects/[id]/governance/reports/[reportId]/print": {
    back: "/projects/3/governance/reports/7",
    render: () => GovernanceReportPrint({ params: Promise.resolve({ id: "3", reportId: "7" }) }),
  },
  "projects/[id]/meetings/[meetingId]/print": {
    back: `/projects/${PROJECT}/meetings/${meetingId}`,
    render: () =>
      MinutesPrint({
        params: Promise.resolve({ id: String(PROJECT), meetingId: String(meetingId) }),
      }),
  },
  "projects/[id]/notes/[noteId]/print": {
    back: "/projects/3/notes/12",
    render: () => ProjectNotePrint({ params: Promise.resolve({ id: "3", noteId: "12" }) }),
  },
  "notes/[noteId]/print": {
    back: "/notes/9",
    render: () => SharedNotePrint({ params: Promise.resolve({ noteId: "9" }) }),
  },
};

const ROOT = "src/app/(print)";

function printRoutes(dir = ""): string[] {
  return readdirSync(`${ROOT}/${dir}`, { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return printRoutes(path);
    return entry.name === "page.tsx" ? [dir] : [];
  });
}

async function html(route: string) {
  const page = await PAGES[route]!.render();
  return renderToStaticMarkup(createElement("div", null, page));
}

describe("every print page has a way back", () => {
  beforeEach(() => {
    slot.allowed = true;
  });

  it("covers every page outside the app shell", () => {
    expect(printRoutes().sort()).toEqual(Object.keys(PAGES).sort());
  });

  it.each(Object.keys(PAGES))("%s links back to what it prints", async (route) => {
    expect(await html(route)).toContain(`href="${PAGES[route]!.back}"`);
  });

  it.each(Object.keys(PAGES))("%s still links back when asked for too often", async (route) => {
    slot.allowed = false;
    expect(await html(route)).toContain(`href="${PAGES[route]!.back}"`);
  });

  it("keeps the governance report's link and print button out of the printed document", async () => {
    const page = await html("projects/[id]/governance/reports/[reportId]/print");
    const bar = /<div class="([^"]*)"><a [^>]*data-testid="report-print-back"/.exec(page);
    expect(bar?.[1]).toContain("print:hidden");
    expect(page).toContain('data-testid="report-print"');
  });
});
