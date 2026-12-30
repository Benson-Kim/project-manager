import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { sectionMarkers } from "@/lib/messages/projects";
import type { PageMarkerState } from "../section-markers";

const marks = vi.hoisted(() => ({
  stateOf: (() => null) as (segment: string) => PageMarkerState | null,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/7/risks-issues",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));
vi.mock("../use-section-markers", () => ({ useSectionMarkers: () => marks.stateOf }));

import { ProjectSectionNav } from "../project-section-nav";
import { MarkerKey } from "../section-marker";
import { allowedModulesMap } from "../project-sections";

const render = (showMarkers: boolean) =>
  renderToStaticMarkup(
    createElement(ProjectSectionNav, {
      projectId: 7,
      governanceMode: "Full",
      userId: 3,
      showMarkers,
      allowedSections: allowedModulesMap((permission) => permission === "risks-issues:read"),
    }),
  );

/** The visible and announced name of each link or button, without its markup. */
const names = (markup: string) =>
  [...markup.matchAll(/<(a|button)\b[^>]*>(.*?)<\/\1>/g)].map((match) =>
    match[2]!.split(/<[^>]+>/).join(""),
  );

describe("project menu markers", () => {
  it("adds nothing when the setting is off", () => {
    marks.stateOf = () => "new";
    const markup = render(false);
    expect(markup).not.toContain("data-marker");
    expect(markup).not.toContain("aria-describedby");
    expect(markup).not.toContain(sectionMarkers.page.new);
  });

  it("keeps the slot but says nothing while the counts are unknown", () => {
    marks.stateOf = () => null;
    const markup = render(true);
    expect(markup).toContain('<span aria-hidden="true" class="ml-1.5');
    expect(markup).not.toContain("data-marker");
    expect(markup).not.toContain("aria-describedby");
  });

  it("describes each state outside the link so its name does not change", () => {
    marks.stateOf = () => null;
    const plain = names(render(true));
    marks.stateOf = () => "changed";
    const markup = render(true);
    expect(names(markup)).toEqual(plain);
    expect(markup).toContain('data-marker="changed"');
    const id = /aria-describedby="([^"]+)"/.exec(markup)?.[1];
    expect(id).toBeTruthy();
    expect(markup).toContain(`<span id="${id}">${sectionMarkers.page.changed}</span>`);
    expect(markup).toMatch(/<div hidden="">/);
  });

  it("puts no hover bubble on a button that opens a menu, where it would cover the menu", () => {
    marks.stateOf = () => "new";
    const markup = renderToStaticMarkup(
      createElement(ProjectSectionNav, {
        projectId: 7,
        governanceMode: "Full",
        userId: 3,
        showMarkers: true,
      }),
    );
    const buttons = markup.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).toContain("aria-describedby");
      expect(button).not.toContain("data-help");
      expect(button).toContain(`title="${sectionMarkers.group.new}"`);
    }
  });

  it("explains the three shapes in a key that takes no focus", () => {
    const markup = renderToStaticMarkup(createElement(MarkerKey));
    expect(markup).toMatch(/^<div aria-hidden="true"/);
    expect(markup).not.toMatch(/<(a|button|input)\b|tabindex/);
    for (const state of ["empty", "new", "seen"] as const) {
      expect(markup).toContain(sectionMarkers.key[state]);
      expect(markup).toContain(`data-marker="${state}"`);
    }
  });

  it("gives each state its own shape", () => {
    const shape = (state: PageMarkerState) => {
      marks.stateOf = () => state;
      return /<svg[^>]*>(.*?)<\/svg>/.exec(render(true))?.[1];
    };
    expect(new Set([shape("empty"), shape("new"), shape("seen")]).size).toBe(3);
  });
});
