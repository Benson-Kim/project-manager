import { describe, expect, it } from "vitest";
import { FONT_SIZES_PT } from "@/components/ui/rich-text/toolbar-model";
import { localPathProblem } from "../rich-text/links";
import { sanitizeRichText } from "../rich-text/sanitize";

const sized = (size: string) => sanitizeRichText(`<p><span style="font-size:${size}">x</span></p>`);

describe("a pasted font size", () => {
  it("keeps every size the toolbar offers", () => {
    for (const pt of FONT_SIZES_PT) {
      expect(sized(`${pt}pt`), `${pt}pt`).toContain(`font-size:${pt}pt`);
    }
  });

  it("keeps a size up to 200", () => {
    expect(sized("200pt")).toContain("font-size:200pt");
    expect(sized("199.5px")).toContain("font-size:199.5px");
  });

  it("drops a size that fills the screen with one glyph, or hides the text", () => {
    for (const size of ["201pt", "999pt", "999px", "1000pt", "0pt", "00pt", "012pt", "200.5pt"]) {
      const out = sized(size);
      expect(out, size).not.toContain("font-size");
      expect(out, size).toContain("x");
    }
  });
});

describe("a folder path that names a file Windows would launch or mount", () => {
  it("is refused as an executable, whatever the case or trailing dots", () => {
    for (const extension of [
      "url",
      "scf",
      "chm",
      "dll",
      "iso",
      "vhdx",
      "library-ms",
      "search-ms",
      "settingcontent-ms",
      "appref-ms",
      "application",
      "jnlp",
      "mht",
      "py",
      "docm",
      "xlsm",
    ]) {
      expect(localPathProblem(String.raw`C:\Users\me\Desktop\thing.${extension}`), extension).toBe(
        "executable",
      );
      expect(
        localPathProblem(String.raw`C:\Users\me\Desktop\thing.${extension.toUpperCase()}`),
        extension,
      ).toBe("executable");
      expect(
        localPathProblem(String.raw`C:\Users\me\Desktop\thing.${extension}. `),
        extension,
      ).toBe("executable");
    }
  });

  it("still accepts an ordinary project folder, dots in the name included", () => {
    for (const folder of [
      String.raw`C:\Projects\CIUSS Pilot 2025`,
      String.raw`C:\Projects\Phase 1.2 review`,
      String.raw`C:\Projects\v2.0`,
    ]) {
      expect(localPathProblem(folder), folder).toBeNull();
    }
  });
});
