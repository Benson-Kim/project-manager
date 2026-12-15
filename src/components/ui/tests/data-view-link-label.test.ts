import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/projects/2/deliverables",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => vi.fn() }));
vi.mock("@/components/ui/data-view/save-view-preference", () => ({
  saveListLayout: vi.fn(),
  saveViewPreference: vi.fn(),
}));

import type { ViewMode } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { DataView } from "../data-view/data-view";
import type { DataViewProps } from "../data-view/types";

type Row = { id: number; name: string };

function drawn(initialView: ViewMode) {
  const props: DataViewProps<Row> = {
    moduleKey: "key-deliverables",
    rows: [{ id: 7, name: "Steel frame" }],
    totalCount: 1,
    page: 1,
    initialView,
    columns: [{ key: "name", header: "Name", priority: 1, render: (row) => row.name }],
    getRowId: (row) => row.id,
    getRowLabel: (row) => row.name,
    renderCard: (row) => row.name,
    bulkActions: () => null,
    empty: null,
  };
  return renderToStaticMarkup(createElement(DataView<Row>, props));
}

describe("what a row is called when it is linked", () => {
  it.each([
    ["grid", "<li"],
    ["list", "<tr"],
  ] as const)("is the record's own name in the %s view", (view, row) => {
    const html = drawn(view);
    expect(html).toMatch(new RegExp(`${row}[^>]*data-cl-anchor-key="row:7"`));
    expect(html).toContain('data-cl-anchor-label="Steel frame"');
    expect(html).toContain(`aria-label="${messages.list.selectRow("Steel frame")}"`);
  });
});
