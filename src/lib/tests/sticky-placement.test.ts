import { describe, expect, it } from "vitest";
import { clampPlace, stickyLeft, stickyPlaceAt, stickySeat } from "@/lib/sticky/palette";
import { stickyHasLink, stickyTextParts } from "@/lib/sticky/text-links";

const PACK = String.raw`C:\Projects\Burton\Pack`;
const SHELL = String.raw`C:\Windows\System32\cmd.exe`;

describe("where a sticky is put", () => {
  const area = { left: 100, top: 50, width: 1000 };

  it("leaves a note where it was put, held by its middle", () => {
    expect(stickyPlaceAt({ x: 400, y: 250 }, area, 0)).toEqual({ x: 204, y: 200 });
  });

  it("takes the next free seat when nothing says where", () => {
    expect(stickyPlaceAt(null, area, 0)).toEqual(stickySeat(0));
    expect(stickyPlaceAt({ x: 400, y: 250 }, null, 2)).toEqual(stickySeat(2));
  });

  it("keeps a note on the page", () => {
    expect(stickyPlaceAt({ x: 0, y: 0 }, area, 0)).toEqual({ x: 0, y: 0 });
    expect(stickyPlaceAt({ x: 5000, y: 60 }, area, 0).x).toBe(1000 - 192);
    expect(clampPlace(-30)).toBe(0);
    expect(clampPlace(999_999)).toBe(20_000);
  });

  it("draws a note inside a page narrower than the one it was put on", () => {
    expect(stickyLeft(800)).toBe("min(800px, max(0px, 100% - 192px))");
  });
});

describe("what a sticky carries", () => {
  it("leaves a folder path on its own line as a link to follow", () => {
    expect(stickyTextParts(`The pack is here\n${PACK}`)).toContainEqual({
      kind: "path",
      value: PACK,
    });
    expect(stickyHasLink(PACK)).toBe(true);
  });

  it("leaves an address on its own line as a link to follow", () => {
    expect(stickyTextParts("https://example.com/plan")).toEqual([
      { kind: "url", value: "https://example.com/plan" },
    ]);
  });

  it("keeps plain words plain, and a path inside a sentence with them", () => {
    expect(stickyHasLink("Ask Peter about the budget")).toBe(false);
    expect(stickyHasLink(`see ${PACK} for the rest`)).toBe(false);
  });

  it("refuses what must not be opened", () => {
    expect(stickyHasLink(SHELL)).toBe(false);
    expect(stickyHasLink("javascript:alert(1)")).toBe(false);
    expect(stickyHasLink("https://user:pass@example.com/secret")).toBe(false);
    expect(stickyHasLink("https://example.com/\u0007")).toBe(false);
    expect(stickyHasLink(String.raw`C:\CON\Docs`)).toBe(false);
    expect(stickyHasLink("\u202EC:\\Projects\\Burton")).toBe(false);
    expect(stickyHasLink(`\u2002${PACK}`)).toBe(false);
    expect(stickyHasLink("\u00A0https://example.com\uFEFF")).toBe(false);
  });

  it("keeps every word of the note, line breaks included", () => {
    const text = `  ${PACK}  \nand then\nhttps://example.com`;
    expect(
      stickyTextParts(text)
        .map((part) => part.value)
        .join(""),
    ).toBe(text);
  });
});
