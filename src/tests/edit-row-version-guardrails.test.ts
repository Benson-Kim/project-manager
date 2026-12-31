import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "..");

/** Its row is the one the page stored when the sheet was opened, which no refresh replaces. */
const HOLDS_THE_OPENED_ROW = ["modules/governance/components/product-description-sheet.tsx"];

const HIDDEN_ROW_VER = /name="rowVer"\s+value=\{([^}]*)\}/g;
const HELD = /^(shown\w*RowVer|rowVer|editRowVer\(.*)$/s;

const forms = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".tsx") && !HOLDS_THE_OPENED_ROW.includes(file));

describe("edit forms send the version they were opened with", () => {
  it("never puts a live row's version in a form", () => {
    const live = forms.flatMap((file) =>
      [...readFileSync(path.join(SRC, file), "utf8").matchAll(HIDDEN_ROW_VER)]
        .map((match) => match[1]!.trim())
        .filter((value) => !HELD.test(value))
        .map((value) => `${file}: ${value}`),
    );
    expect(live).toEqual([]);
  });
});
