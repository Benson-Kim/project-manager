import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/provider", () => ({ auth: {} }));

let panel: ReactNode = null;
vi.mock("@/components/ui/dialog", () => ({
  Sheet: ({ children }: { children: ReactNode }) => {
    panel = children;
    return null;
  },
}));
vi.mock("@/components/ui/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/projects/2/risks-issues",
  useSearchParams: () => new URLSearchParams("id=7"),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));
vi.mock("@/components/undo/page-history", () => ({
  usePageHistory: () => ({ book: {}, record: vi.fn() }),
}));
vi.mock("../actions", () => ({
  createRiskIssueAction: vi.fn(),
  updateRiskIssueAction: vi.fn(),
  deleteRiskIssueAction: vi.fn(),
  linkRiskIssueDecisionAction: vi.fn(),
}));

import { BoardDecisionPanel } from "../components/board-decision-panel";
import { RiskIssueSheet } from "../components/risk-issue-sheet";
import type { RiskIssueRow } from "../schemas/risk-issue";

const issue = { RiskIssueId: 7, ProjectId: 2, Category: "Issue", RowVer: 42 } as RiskIssueRow;

describe("the side panel of an issue", () => {
  beforeEach(() => {
    panel = null;
  });

  it("gives the record form and the board decision form different keys", () => {
    renderToStaticMarkup(
      createElement(RiskIssueSheet, {
        item: issue,
        isNew: false,
        projectId: 2,
        canEdit: true,
        canDelete: true,
      }),
    );
    const forms: unknown[] = [];
    const keys: string[] = [];
    Children.forEach(panel, (child) => {
      if (!isValidElement(child) || child.key === null) return;
      forms.push(child.type);
      keys.push(child.key);
    });
    expect(forms).toEqual(["form", BoardDecisionPanel]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
