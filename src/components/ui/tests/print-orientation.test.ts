import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ORIENTATIONS, readOrientation } from "../print-orientation";

const css = () => readFileSync("src/app/globals.css", "utf8").replace(/\r\n/g, "\n");

describe("print orientation", () => {
  it("offers the two directions a page can take", () => {
    expect([...ORIENTATIONS]).toEqual(["portrait", "landscape"]);
  });

  it("stays portrait unless landscape was chosen, whatever was stored", () => {
    expect(readOrientation("landscape")).toBe("landscape");
    expect(readOrientation("portrait")).toBe("portrait");
    expect(readOrientation(null)).toBe("portrait");
    expect(readOrientation("")).toBe("portrait");
    expect(readOrientation("sideways")).toBe("portrait");
  });

  it("prints the minutes on the paper the page asks for", () => {
    const sheet = css();
    expect(sheet).toContain("@page minutes {");
    expect(sheet).toMatch(/@page minutes \{\s*size: A4 portrait;/);
    expect(sheet).toMatch(/@page minutesLandscape \{\s*size: A4 landscape;/);
    expect(sheet).toContain('[data-print-page="minutes"][data-orientation="landscape"] {');
  });
});
