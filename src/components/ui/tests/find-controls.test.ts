import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { FindControls } from "../rich-text/find-controls";

const M = messages.richText;
const noop = () => undefined;

function render(over: Record<string, unknown> = {}, children?: ReactNode) {
  return renderToStaticMarkup(
    createElement(
      FindControls,
      {
        label: "Find here",
        inputRef: null,
        query: "",
        onQueryChange: noop,
        status: "",
        canStep: false,
        onStep: noop,
        onClose: noop,
        ...over,
      },
      children,
    ),
  );
}

const tagWith = (html: string, label: string) =>
  html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "";

describe("FindControls", () => {
  it("names the search box and shows what was typed", () => {
    const html = render({ query: "rebar" });
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="Find here"');
    expect(html).toContain('placeholder="Find here"');
    expect(html).toContain('value="rebar"');
  });

  it("says the count in a status region", () => {
    expect(render({ status: "2 of 5" })).toMatch(/<span role="status"[^>]*>2 of 5<\/span>/);
  });

  it("disables both arrows until there is a match to step to", () => {
    const without = render({ canStep: false });
    expect(tagWith(without, M.previousMatch)).toContain('disabled=""');
    expect(tagWith(without, M.nextMatch)).toContain('disabled=""');
    const matched = render({ canStep: true });
    expect(tagWith(matched, M.previousMatch)).not.toContain('disabled=""');
    expect(tagWith(matched, M.nextMatch)).not.toContain('disabled=""');
  });

  it("keeps Close available whatever the search found", () => {
    expect(tagWith(render({ canStep: false }), M.closeFind)).not.toContain('disabled=""');
  });

  it("carries only the test ids it is given", () => {
    expect(render()).not.toContain("data-testid");
    const html = render({ testIds: { input: "box", count: "n", next: "go", close: "x" } });
    for (const id of ["box", "n", "go", "x"]) expect(html).toContain(`data-testid="${id}"`);
    expect(html.match(/data-testid=/g)).toHaveLength(4);
  });

  it("puts extra buttons between the arrows and Close", () => {
    const html = render({}, createElement("button", { id: "extra" }, "Replace"));
    const at = (needle: string) => html.indexOf(needle);
    expect(at(`aria-label="${M.nextMatch}"`)).toBeLessThan(at('id="extra"'));
    expect(at('id="extra"')).toBeLessThan(at(`aria-label="${M.closeFind}"`));
  });
});
