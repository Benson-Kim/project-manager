import { describe, expect, it } from "vitest";
import {
  MAX_PASSAGE_LEN,
  findPassage,
  passageAt,
  passageSchema,
  passageText,
  samePassage,
  withoutSpace,
} from "../schemas/passage";

const PAGE = withoutSpace(
  "Budget review. On disk, include the archive folder. Later: on disk, include the logs. Done.",
);

function select(page: string, words: string) {
  const start = page.indexOf(withoutSpace(words));
  return passageAt(page, start, start + withoutSpace(words).length, words);
}

describe("passageAt", () => {
  it("keeps the words as shown and a few spaceless characters either side", () => {
    const p = select(PAGE, "include the archive\n folder");
    expect(p).toEqual({
      exact: "include the archive folder",
      prefix: "Budgetreview.Ondisk,",
      suffix: ".Later:ondisk,includethelogs.Don",
    });
  });

  it("is nothing when only space was selected", () => {
    expect(passageAt(PAGE, 3, 3, "   ")).toBeNull();
  });

  it("keeps the start of a long selection", () => {
    const long = "word ".repeat(200);
    const page = withoutSpace(long);
    const p = passageAt(page, 0, page.length, long);
    expect(p?.exact.length).toBeLessThanOrEqual(MAX_PASSAGE_LEN);
    expect(p && findPassage(page, p)?.start).toBe(0);
  });
});

describe("findPassage", () => {
  it("finds the passage again", () => {
    const p = select(PAGE, "include the archive folder")!;
    const at = findPassage(PAGE, p)!;
    expect(PAGE.slice(at.start, at.end)).toBe("includethearchivefolder");
  });

  it("tells two places with the same words apart by their surroundings", () => {
    const second = PAGE.indexOf("ondisk,include");
    const p = passageAt(PAGE, second, second + "ondisk,include".length, "on disk, include")!;
    expect(findPassage(PAGE, p)?.start).toBe(second);
    const firstAt = PAGE.indexOf("Ondisk,include");
    expect(firstAt).toBeLessThan(second);
  });

  it("still finds it after the text around it is re-wrapped or moved", () => {
    const p = select(PAGE, "include the archive folder")!;
    const edited = withoutSpace(
      "New intro line.\n\nBudget review.\nOn disk, include the archive folder. Later: on disk, include the logs. Done.",
    );
    const at = findPassage(edited, p)!;
    expect(edited.slice(at.start, at.end)).toBe("includethearchivefolder");
  });

  it("takes the span between unchanged surroundings when the words were rewritten", () => {
    const p = select(PAGE, "include the archive folder")!;
    const edited = withoutSpace(
      "Budget review. On disk, keep every archived file. Later: on disk, include the logs. Done.",
    );
    const at = findPassage(edited, p)!;
    expect(edited.slice(at.start, at.end)).toBe("keepeveryarchivedfile");
  });

  it("is null when the passage and its surroundings are gone", () => {
    const p = select(PAGE, "include the archive folder")!;
    expect(findPassage(withoutSpace("Something else entirely."), p)).toBeNull();
  });
});

describe("passageSchema", () => {
  it("cleans the words and drops space from the surroundings", () => {
    expect(passageSchema.parse({ exact: "  a\n\tb  ", prefix: "x y", suffix: " z " })).toEqual({
      exact: "a b",
      prefix: "xy",
      suffix: "z",
    });
  });

  it("refuses markup, empty words, and long passages", () => {
    expect(passageSchema.safeParse({ exact: "<b>x</b>", prefix: "", suffix: "" }).success).toBe(
      false,
    );
    expect(passageSchema.safeParse({ exact: "   ", prefix: "", suffix: "" }).success).toBe(false);
    expect(
      passageSchema.safeParse({ exact: "x".repeat(301), prefix: "", suffix: "" }).success,
    ).toBe(false);
    expect(
      passageSchema.safeParse({ exact: "x", prefix: "y".repeat(33), suffix: "" }).success,
    ).toBe(false);
  });
});

describe("samePassage and passageText", () => {
  it("compares the words", () => {
    expect(samePassage(null, undefined)).toBe(true);
    expect(samePassage({ exact: "a" }, { exact: "a" })).toBe(true);
    expect(samePassage({ exact: "a" }, null)).toBe(false);
    expect(passageText("a\r\n b")).toBe("a b");
  });
});
