import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { documentActions } from "../document-actions";
import { RowActions, type RowAction } from "../row-actions";

const draw = (actions: RowAction[]) =>
  renderToStaticMarkup(createElement(RowActions, { actions, testId: "row" }));

describe("RowActions", () => {
  it("draws nothing at all when no action is offered: no row and no empty ⋮", () => {
    expect(draw([])).toBe("");
    expect(draw([{ id: "a", label: "Delete", hidden: true, run: () => {} }])).toBe("");
  });

  it("names each action once, in full, with its short word on the button", () => {
    const html = draw([
      { id: "a", label: "Rename", name: "Rename whiteboard Plan", testId: "a", run: () => {} },
      { id: "b", label: "Delete", testId: "b", hidden: true, run: () => {} },
    ]);
    expect(html.match(/aria-label="Rename whiteboard Plan"/g)).toHaveLength(1);
    expect(html.match(/>Rename</g)).toHaveLength(1);
    expect(html).not.toContain("Delete");
  });

  it("offers only the forms a document has", () => {
    const actions = documentActions({ title: "Report", pdf: "/r.pdf", testId: "r" });
    const html = draw(actions);
    expect(html).toContain('href="/r.pdf"');
    expect(html).toContain("download");
    expect(html).not.toContain("Word");
    expect(html).not.toContain("Print");
  });
});
