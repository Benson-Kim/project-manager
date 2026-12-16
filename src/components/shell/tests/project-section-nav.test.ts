import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const navMocks = vi.hoisted(() => ({
  pathname: "/projects/7/risks-issues",
  search: "",
  portals: [] as ReactNode[],
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navMocks.pathname,
  useSearchParams: () => new URLSearchParams(navMocks.search),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    [k: string]: unknown;
  }) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    type: "a",
    key: null,
    props: { href, children, ...rest },
  }),
}));

vi.mock("react-dom", async () => {
  const actual = await vi.importActual<typeof import("react-dom")>("react-dom");
  return {
    ...actual,
    createPortal: (node: ReactNode) => {
      navMocks.portals.push(node);
      return node;
    },
  };
});

import { ProjectSectionNav, clampPanelLeft } from "../project-section-nav";
import { allowedModulesMap } from "../project-sections";

describe("clampPanelLeft", () => {
  it("keeps a panel aligned with its trigger when it fits within the viewport", () => {
    expect(clampPanelLeft(120, 176, 1280)).toBe(120);
  });

  it("clamps a right-edge trigger panel within a 360px mobile viewport", () => {
    // 360 - 176 - 8 = 176
    expect(clampPanelLeft(290, 176, 360)).toBe(176);
  });

  it("caps oversized panels to viewport width minus horizontal margins", () => {
    // effectiveWidth = min(400, 360 - 16) = 344 -> max left = 8
    expect(clampPanelLeft(200, 400, 360)).toBe(8);
  });

  it("clamps negative trigger positions inside a horizontally scrolled nav bar", () => {
    expect(clampPanelLeft(-32, 176, 360)).toBe(8);
  });

  it("preserves horizontal page scroll offset for absolute document positioning", () => {
    expect(clampPanelLeft(290, 176, 360, 40)).toBe(216);
    expect(clampPanelLeft(-10, 176, 360, 40)).toBe(48);
  });
});

describe("ProjectSectionNav component (AUD-ARCH-M7)", () => {
  it("renders accessible project navigation groups, marks active section, and respects allowedSections", () => {
    navMocks.pathname = "/projects/7/risks-issues";
    const fullMarkup = renderToStaticMarkup(
      createElement(ProjectSectionNav, { projectId: 7, governanceMode: "Full" }),
    );

    expect(fullMarkup).toContain('data-testid="project-section-nav"');
    expect(fullMarkup).toContain('aria-expanded="false"');
    expect(fullMarkup).toContain("Strategy &amp; Financials");
    expect(fullMarkup).toContain("Governance");

    // Restricted permissions collapse filtered 1-section groups into direct links.
    const restrictedMarkup = renderToStaticMarkup(
      createElement(ProjectSectionNav, {
        projectId: 7,
        governanceMode: "Light",
        allowedSections: allowedModulesMap((permission) => permission === "risks-issues:read"),
      }),
    );
    expect(restrictedMarkup).toContain('href="/projects/7"');
    expect(restrictedMarkup).toContain('href="/projects/7/risks-issues"');
    expect(restrictedMarkup).toContain('aria-current="page"');
  });
});
