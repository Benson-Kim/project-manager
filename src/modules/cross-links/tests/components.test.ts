import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/modules/search/actions", () => ({
  searchGlobalAction: vi.fn(),
}));

import { AnchorSlot } from "../components/anchor-slot";
import {
  consumeCrossLinkArrival,
  consumeCrossLinkReturnHop,
  rememberCrossLinkReturnHop,
} from "../components/link-travel";
import { LinkNoteFooter } from "../components/link-note";
import {
  readPageEntityFromDom,
  resolveEndpointFromTarget,
  writeElectronContextMenuHint,
} from "../components/anchor-capture";
import {
  CrossLinkMenuContext,
  type CrossLinkMenuContextValue,
} from "../components/context-menu-bridge";
import { ArrivalReturn } from "../components/arrival-return";
import { crossLinkKey, crossLinkPlace, endHome } from "../components/board-stickies";
import { CrossLinkDialog } from "../components/cross-link-dialog";
import {
  clearPendingCrossLink,
  readPendingCrossLink,
  setPendingCrossLink,
  subscribePendingCrossLink,
} from "../components/pending-link-storage";
import { PendingPortalDock } from "../components/pending-portal-dock";
import type { CrossLinkItem } from "../schemas/cross-link";
import type { PageNoteItem } from "../schemas/page-note";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  private listeners = new Set<(e: MessageEvent) => void>();
  constructor(readonly name: string) {
    const set = FakeBroadcastChannel.channels.get(name) ?? new Set();
    set.add(this);
    FakeBroadcastChannel.channels.set(name, set);
  }
  addEventListener(_type: string, fn: (e: MessageEvent) => void) {
    this.listeners.add(fn);
  }
  removeEventListener(_type: string, fn: (e: MessageEvent) => void) {
    this.listeners.delete(fn);
  }
  postMessage(data: unknown) {
    const peers = FakeBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer === this) continue;
      for (const fn of peer.listeners) {
        fn({ data } as MessageEvent);
      }
    }
  }
  close() {
    FakeBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

function makeCtx(overrides: Partial<CrossLinkMenuContextValue> = {}): CrossLinkMenuContextValue {
  return {
    location: {
      moduleKey: "decisions",
      projectId: 2,
      entityId: null,
      subEntityId: null,
      anchorKind: "page",
      anchorKey: null,
    },
    pageLabel: "Decisions",
    pendingSource: null,
    links: [],
    rowOfLink: new Map(),
    notes: [],
    loading: false,
    currentUserId: 4,
    openAddPageNote: vi.fn(),
    startCrossLink: vi.fn(),
    completeCrossLink: vi.fn(),
    cancelPendingCrossLink: vi.fn(),
    openEditCrossLink: vi.fn(),
    openDeleteCrossLink: vi.fn(),
    changeCrossLink: vi.fn(),
    refresh: vi.fn(),
    setPassagePages: vi.fn(),
    ...overrides,
  };
}

const SAMPLE_LINK: CrossLinkItem = {
  crossLinkId: 101,
  side: "A",
  here: {
    moduleKey: "decisions",
    projectId: 2,
    entityId: 12,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: "row:12",
    label: "Approve vendor",
    href: "/projects/2/decisions?id=12#cl-row:12",
    posX: 120,
    posY: 80,
    passage: null,
    fromWords: null,
    hidden: false,
  },
  there: {
    moduleKey: "risks-issues",
    projectId: 5,
    entityId: 88,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: "row:88",
    label: "SLA delay",
    href: "/projects/5/risks-issues?id=88#cl-row:88",
    posX: 240,
    posY: 160,
    passage: null,
    fromWords: null,
    hidden: false,
  },
  endA: {
    moduleKey: "decisions",
    projectId: 2,
    entityId: 12,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: "row:12",
    label: "Approve vendor",
    href: "/projects/2/decisions?id=12#cl-row:12",
    posX: 120,
    posY: 80,
    passage: null,
    fromWords: null,
    hidden: false,
  },
  endB: {
    moduleKey: "risks-issues",
    projectId: 5,
    entityId: 88,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: "row:88",
    label: "SLA delay",
    href: "/projects/5/risks-issues?id=88#cl-row:88",
    posX: 240,
    posY: 160,
    passage: null,
    fromWords: null,
    hidden: false,
  },
  linkTitle: "Linked mitigation",
  noteText: "Wait for Q3 SLA review",
  color: "sky",
  createdBy: 4,
  createdAtUtc: "2026-11-27T09:00:00.000Z",
  updatedAtUtc: null,
  rowVer: 1,
};

const SAMPLE_NOTE: PageNoteItem = {
  pageNoteId: 202,
  moduleKey: "decisions",
  projectId: 2,
  entityId: 12,
  subEntityId: null,
  anchorKind: "record",
  anchorKey: "row:12",
  anchorLabel: "Approve vendor",
  body: "Check sign-off before Friday",
  color: "yellow",
  posX: 24,
  posY: 24,
  href: "/projects/2/decisions?id=12#cl-row:12",
  createdBy: 4,
  createdAtUtc: "2026-11-27T09:00:00.000Z",
  updatedAtUtc: null,
  isHidden: false,
  rowVer: 1,
};

describe("cross-links client storage, DOM capture, and sticky/portal UI", () => {
  beforeEach(() => {
    FakeBroadcastChannel.channels.clear();
    vi.stubGlobal("window", { sessionStorage: new MemoryStorage() });
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tells the screen a link lands on which link was followed, once, and only that screen", () => {
    rememberCrossLinkReturnHop(SAMPLE_LINK);
    expect(consumeCrossLinkArrival("/projects/2/decisions")).toBeNull();
    expect(consumeCrossLinkReturnHop("/projects/5/risks-issues")).toEqual({
      returnHref: "/projects/2/decisions?id=12#cl-row:12",
      returnLabel: "Approve vendor",
    });
    expect(consumeCrossLinkArrival("/projects/5/risks-issues")).toEqual({
      crossLinkId: 101,
      side: "B",
    });
    expect(consumeCrossLinkArrival("/projects/5/risks-issues")).toBeNull();
  });

  it("ignores a tampered or stale arrival", () => {
    const store = window.sessionStorage as unknown as MemoryStorage;
    store.setItem(
      "pm:cross-link-arrival:v1",
      JSON.stringify({ crossLinkId: "1;drop", targetPath: "/todo", savedAtMs: Date.now() }),
    );
    expect(consumeCrossLinkArrival("/todo")).toBeNull();
    store.setItem(
      "pm:cross-link-arrival:v1",
      JSON.stringify({ crossLinkId: 4, targetPath: "/todo", savedAtMs: Date.now() - 120_000 }),
    );
    expect(consumeCrossLinkArrival("/todo")).toBeNull();
  });

  it("persists pending source in sessionStorage and syncs across BroadcastChannel peers", () => {
    const received: Array<ReturnType<typeof readPendingCrossLink>> = [];
    const unsub = subscribePendingCrossLink((next) => received.push(next));

    const saved = setPendingCrossLink(
      {
        moduleKey: "risks-issues",
        projectId: 2,
        entityId: 9,
        subEntityId: null,
        anchorKind: "record",
        anchorKey: "row:9",
        label: "Vendor bottleneck",
      },
      { x: 40, y: 24 },
    );

    expect(readPendingCrossLink()?.label).toBe("Vendor bottleneck");
    expect(received.at(-1)?.entityId).toBe(9);
    expect(saved.startedAtIso).toBeTruthy();

    clearPendingCrossLink();
    expect(readPendingCrossLink()).toBeNull();
    expect(received.at(-1)).toBeNull();
    unsub();
  });

  it("rejects tampered sessionStorage pending payloads safely", () => {
    (window.sessionStorage as unknown as MemoryStorage).setItem(
      "pm:pending-cross-link:v1",
      JSON.stringify({
        moduleKey: "javascript:alert(1)",
        projectId: 1,
        entityId: null,
        subEntityId: null,
        anchorKind: "page",
        anchorKey: null,
        label: "Bad",
        startedAtIso: "now",
      }),
    );
    expect(readPendingCrossLink()).toBeNull();
  });

  it("reads workspace page entity & record anchors without raw URLs or pixels", () => {
    vi.stubGlobal("document", { title: "Diagrams — Project Manager" });

    const fakePageRoot = {
      querySelector(sel: string) {
        if (sel === "[data-cl-page-entity]") {
          return { dataset: { clPageEntity: "44", clPageLabel: "Billing Flow" } };
        }
        return null;
      },
    } as unknown as ParentNode;

    expect(readPageEntityFromDom(fakePageRoot)).toEqual({
      entityId: 44,
      label: "Billing Flow",
    });

    const anchorNode = {
      dataset: {
        clAnchor: "subrecord",
        clAnchorKey: "shape:task_1",
        clAnchorLabel: "Review <b>invoice</b>",
      },
    };
    const fakeTarget = {
      closest: (s: string) => (s === "[data-cl-anchor]" ? anchorNode : null),
    };
    vi.stubGlobal("Element", fakeTarget.constructor);

    const ep = resolveEndpointFromTarget(
      fakeTarget as unknown as EventTarget,
      "/projects/3/bpmn",
      "",
      fakePageRoot,
    );
    expect(ep).toEqual({
      moduleKey: "bpmn",
      projectId: 3,
      entityId: 44,
      subEntityId: null,
      anchorKind: "subrecord",
      anchorKey: "shape:task_1",
      label: "Review  invoice",
    });
  });

  it("writes clamped 4-field dataset hint for Electron without self-completion", () => {
    const dataset: Record<string, string> = {};
    vi.stubGlobal("document", { documentElement: { dataset } });

    const endpoint = {
      moduleKey: "decisions" as const,
      projectId: 2,
      entityId: 12,
      subEntityId: null,
      anchorKind: "record" as const,
      anchorKey: "row:12",
      label: "A".repeat(60),
    };

    writeElectronContextMenuHint({
      location: endpoint,
      endpoint,
      pending: { ...endpoint, startedAtIso: "2026-11-27T00:00:00Z", posX: 0, posY: 0 },
    });

    const sameHint = JSON.parse(dataset.pmContextMenu);
    expect(sameHint.canCompleteLink).toBe(false);
    expect(sameHint.pendingLabel.length).toBe(40);
  });

  it("folds a link beside its record to a note that opens first, and leaves the rest to the board", () => {
    const emptySlot = renderToStaticMarkup(
      React.createElement(
        CrossLinkMenuContext.Provider,
        { value: makeCtx() },
        React.createElement(AnchorSlot, {
          anchorKind: "record",
          anchorKey: "row:99",
          entityId: 99,
        }),
      ),
    );
    expect(emptySlot).toContain('data-cl-slot-key="row:99"');
    expect(emptySlot).toContain('class="hidden"');

    const slotHtml = renderToStaticMarkup(
      React.createElement(
        CrossLinkMenuContext.Provider,
        {
          value: makeCtx({
            links: [SAMPLE_LINK],
            notes: [SAMPLE_NOTE],
            rowOfLink: new Map([["link-101", "row:12"]]),
          }),
        },
        React.createElement(AnchorSlot, {
          anchorKind: "record",
          anchorKey: "row:12",
          entityId: 12,
        }),
      ),
    );
    expect(slotHtml).toContain(`data-testid="cross-link-mark-${SAMPLE_LINK.crossLinkId}"`);
    expect(slotHtml).toContain('data-sticky-mark="note"');
    expect(slotHtml).toContain('aria-expanded="false"');
    expect(slotHtml).not.toContain("href=");
    expect(slotHtml).toContain("Linked mitigation");
    expect(slotHtml).toContain("print:hidden");
    // A note is a sticky placed on the page now, so it is never a mark on a row.
    expect(slotHtml).not.toContain("Check sign-off before Friday");

    // A link marked beside its own row is not drawn twice; the rest are stickies on the board.
    expect(crossLinkPlace(SAMPLE_LINK, 3)).toEqual({ x: 120, y: 80 });
  });

  it("leads from an opened note to the other end by its allowlisted address, or to editing", () => {
    const html = renderToStaticMarkup(
      React.createElement(LinkNoteFooter, {
        link: SAMPLE_LINK,
        testIdPrefix: "cross-link",
        onEdit: () => {},
      }),
    );
    expect(html).toContain('href="/projects/5/risks-issues?id=88#cl-row:88"');
    expect(html).toContain(`data-testid="cross-link-jump-${SAMPLE_LINK.crossLinkId}"`);
    expect(html).toContain(`data-testid="cross-link-edit-${SAMPLE_LINK.crossLinkId}"`);
  });

  it("seats a link made before its end carried a place, and keeps one it was given", () => {
    const unplaced = { ...SAMPLE_LINK, here: { ...SAMPLE_LINK.here, posX: 0, posY: 0 } };
    expect(crossLinkPlace(unplaced, 0)).toEqual({ x: 24, y: 24 });
    expect(crossLinkPlace(unplaced, 5)).toEqual({ x: 232, y: 172 });
  });

  it("draws each end of a link where its record is, and nowhere while it is not shown", () => {
    const { here } = SAMPLE_LINK;
    const now = (rows: string[], openRecordId: number | null = null) => ({
      mountedAnchorKeys: new Set(rows),
      shapeAnchorKeys: new Set(["shape:task_1"]),
      openRecordId,
    });
    const row = { at: "row", anchorKey: "row:12" };
    expect(endHome(here, now(["row:12"]))).toEqual(row);
    expect(endHome(here, now(["row:13"]))).toBeNull();
    expect(endHome(here, now([], 12))).toEqual({ at: "record" });

    const fromSheet = { ...here, anchorKind: "page" as const, anchorKey: null };
    expect(endHome(fromSheet, now(["row:12"], 12))).toEqual({ at: "record" });
    expect(endHome(fromSheet, now(["row:12"]))).toEqual(row);
    expect(endHome(fromSheet, now([], 13))).toBeNull();

    const wholePage = { ...fromSheet, entityId: null };
    expect(endHome(wholePage, now(["row:12"], 12))).toEqual({ at: "page" });
    const onDiagram = {
      ...here,
      moduleKey: "deliverables-canvas" as const,
      anchorKey: "shape:task_1",
    };
    expect(endHome(onDiagram, now([]))).toEqual({ at: "shape", anchorKey: "shape:task_1" });
    expect(endHome({ ...onDiagram, anchorKey: "shape:gone" }, now([]))).toBeNull();
    const note = { ...fromSheet, moduleKey: "note" as const };
    expect(endHome(note, now([]))).toEqual({ at: "page" });
  });

  it("names both ends apart when a link has both on one screen", () => {
    const other = { ...SAMPLE_LINK.endA, entityId: 13, anchorKey: "row:13" };
    const sideA: CrossLinkItem = { ...SAMPLE_LINK, endB: other, there: other };
    const sideB: CrossLinkItem = { ...sideA, side: "B", here: other, there: sideA.endA };
    expect(crossLinkKey(sideA)).toBe("link-101");
    expect(crossLinkKey(sideB)).toBe("link-101-b");
    expect(crossLinkKey({ ...SAMPLE_LINK, side: "B" })).toBe("link-101");
  });

  it("offers the way back on arrival and renders PendingPortalDock cleanly", () => {
    const personalNote: PageNoteItem = {
      ...SAMPLE_NOTE,
      moduleKey: "dashboard",
      projectId: null,
      entityId: null,
      anchorKind: "page",
      anchorKey: null,
      anchorLabel: "Home",
      href: "/",
    };

    const html = renderToStaticMarkup(
      React.createElement(
        CrossLinkMenuContext.Provider,
        { value: makeCtx({ notes: [personalNote] }) },
        React.createElement(ArrivalReturn, {
          arrivalReturn: { returnHref: "/projects/2/decisions", returnLabel: "Decisions" },
          onDismiss: vi.fn(),
        }),
      ),
    );
    expect(html).not.toContain("Check sign-off before Friday");
    expect(html).toContain("Back to Decisions");
    expect(
      renderToStaticMarkup(
        React.createElement(ArrivalReturn, { arrivalReturn: null, onDismiss: vi.fn() }),
      ),
    ).toBe("");

    const dockHtml = renderToStaticMarkup(
      React.createElement(PendingPortalDock, {
        pendingSource: {
          moduleKey: "decisions",
          projectId: 2,
          entityId: 12,
          subEntityId: null,
          anchorKind: "record",
          anchorKey: "row:12",
          label: "Decision 12",
          startedAtIso: "2026-11-27T09:00:00Z",
          posX: 0,
          posY: 0,
        },
        currentLocationEndpoint: {
          moduleKey: "risks-issues",
          projectId: 2,
          entityId: 55,
          subEntityId: null,
          anchorKind: "page",
          anchorKey: null,
          label: "Risks & Issues",
        },
        onCompleteWithEndpoint: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(dockHtml).toContain("Decision 12");
    expect(dockHtml).toContain("Complete cross-link");
    expect(dockHtml).toContain("print:hidden");
  });

  it("keeps dialogs free of crashes when closed", () => {
    const closed = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(CrossLinkDialog, {
          open: false,
          mode: "create",
          fromLabel: "A",
          toLabel: "B",
          onOpenChange: vi.fn(),
          onSubmit: vi.fn(),
        }),
      ),
    );
    expect(closed).toBe("");
  });
});
