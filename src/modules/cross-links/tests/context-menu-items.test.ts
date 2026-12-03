import { describe, expect, it, vi } from "vitest";
import { crossLinkMenuEntries, crossLinkMenuItems } from "../components/context-menu-bridge";
import type { PendingCrossLinkSource } from "../components/pending-link-storage";
import type { EndpointWithLabel } from "../schemas/cross-link";

const endpoint = {
  moduleKey: "risks",
  projectId: 1,
  entityId: 2,
  subEntityId: null,
  anchorKind: "page",
  anchorKey: null,
  label: "Here",
} as unknown as EndpointWithLabel;

const pendingSource = {
  moduleKey: "tasks",
  label: "Design review of the harbour crossing and everything after it",
  startedAtIso: "2026-12-02T08:00:00.000Z",
} as unknown as PendingCrossLinkSource;

function menu(pending: PendingCrossLinkSource | null) {
  return {
    pendingSource: pending,
    startCrossLink: vi.fn(),
    completeCrossLink: vi.fn(),
    cancelPendingCrossLink: vi.fn(),
    openAddPageNote: vi.fn(),
  };
}

describe("cross-link menu items", () => {
  it("offers to pick a target and to add a note when nothing waits", () => {
    expect(crossLinkMenuItems({ pending: false, canComplete: false })).toEqual([
      "pickTarget",
      "addPageNote",
    ]);
  });

  it("offers to complete, pick a target and discard when a link waits and this is another place", () => {
    expect(crossLinkMenuItems({ pending: true, canComplete: true })).toEqual([
      "complete",
      "pickTarget",
      "discard",
      "addPageNote",
    ]);
  });

  it("leaves out completing on the place the link started from", () => {
    expect(crossLinkMenuItems({ pending: true, canComplete: false })).toEqual([
      "pickTarget",
      "discard",
      "addPageNote",
    ]);
  });

  it("never offers completing without a waiting link", () => {
    expect(crossLinkMenuItems({ pending: false, canComplete: true })).not.toContain("complete");
  });
});

describe("cross-link menu entries", () => {
  it("keeps the identifiers the menus have always had and adds discard", () => {
    const entries = crossLinkMenuEntries(menu(pendingSource), endpoint, true, vi.fn());
    expect(entries.map((entry) => entry.slug)).toEqual([
      "complete-link",
      "add-link",
      "discard-link",
      "add-note",
    ]);
  });

  it("names the waiting link on the complete entry, cut to forty characters", () => {
    const [complete] = crossLinkMenuEntries(menu(pendingSource), endpoint, true, vi.fn());
    expect(complete.label).toContain(pendingSource.label.slice(0, 40));
    expect(complete.label).not.toContain(pendingSource.label.slice(0, 41));
  });

  it("closes the menu, then runs the action with this place", () => {
    const actions = menu(pendingSource);
    const close = vi.fn();
    const entries = crossLinkMenuEntries(actions, endpoint, true, close);
    const run = (id: string) => entries.find((entry) => entry.id === id)?.run();

    run("complete");
    run("pickTarget");
    run("addPageNote");
    expect(actions.completeCrossLink).toHaveBeenCalledWith(endpoint);
    expect(actions.startCrossLink).toHaveBeenCalledWith(endpoint);
    expect(actions.openAddPageNote).toHaveBeenCalledWith(endpoint);
    expect(close).toHaveBeenCalledTimes(3);
  });

  it("discards the waiting link without touching the others", () => {
    const actions = menu(pendingSource);
    const close = vi.fn();
    crossLinkMenuEntries(actions, endpoint, true, close)
      .find((entry) => entry.id === "discard")
      ?.run();
    expect(actions.cancelPendingCrossLink).toHaveBeenCalledTimes(1);
    expect(actions.completeCrossLink).not.toHaveBeenCalled();
    expect(actions.startCrossLink).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
