import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sidebarInitScript } from "@/components/shell/sidebar-state";
import { projectPanelInitScript } from "@/modules/governance/components/project-panel-state";
import { themeInitScript } from "../theme-provider";
import { prePaintScript, ThemeScript } from "../theme-script";

describe("ThemeScript", () => {
  it("renders the pre-paint script with the CSP nonce into the server HTML", () => {
    const html = renderToStaticMarkup(createElement(ThemeScript, { nonce: "abc" }));
    expect(html).toBe(`<script nonce="abc">${prePaintScript}</script>`);
  });

  it("sets the theme, the sidebar's state and the project panel's", () => {
    expect(prePaintScript).toBe(themeInitScript + sidebarInitScript + projectPanelInitScript);
  });

  it("is what the root layout renders, not next/script (React creates, but never runs, a script on the client)", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toContain("<ThemeScript nonce={nonce} />");
    expect(layout).not.toContain("next/script");
  });
});

/** Runs the pre-paint script against a stored choice and the PC's setting, returning data-theme. */
function prePaintTheme(stored: string | null, pcIsDark: boolean): string | undefined {
  const attributes = new Map<string, string>();
  const run = new Function("localStorage", "matchMedia", "document", themeInitScript) as (
    ...args: unknown[]
  ) => void;
  run({ getItem: () => stored }, () => ({ matches: pcIsDark }), {
    documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) },
  });
  return attributes.get("data-theme");
}

describe("the starting theme", () => {
  it("follows the PC when nothing is stored, which is the System choice", () => {
    expect(prePaintTheme(null, true)).toBe("dark");
    expect(prePaintTheme(null, false)).toBe("light");
  });

  it("keeps a stored light or dark whatever the PC is set to", () => {
    expect(prePaintTheme("light", true)).toBe("light");
    expect(prePaintTheme("dark", false)).toBe("dark");
  });
});
