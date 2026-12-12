import { describe, expect, it } from "vitest";
import {
  IMAGE_MAX_PIXELS,
  IMAGE_MIN_WIDTH,
  imagePixels,
  isAllowedImageSrc,
  stepImageWidth,
} from "../rich-text/images";

describe("imagePixels — a picture's stored size (X4)", () => {
  it.each([
    ["400", "400"],
    [" 400 ", "400"],
    ["0400", "400"],
    [480, "480"],
    ["1", "1"],
    [String(IMAGE_MAX_PIXELS), String(IMAGE_MAX_PIXELS)],
  ])("keeps %s as %s", (value, expected) => {
    expect(imagePixels(value)).toBe(expected);
  });

  it.each([
    "0",
    "-5",
    "400px",
    "50%",
    "40.5",
    "1e3",
    "",
    " ",
    "auto",
    "width:400px",
    String(IMAGE_MAX_PIXELS + 1),
    "99999",
    undefined,
    null,
  ])("refuses %s", (value) => {
    expect(imagePixels(value)).toBeNull();
  });
});

describe("stepImageWidth — resizing a picture from the keyboard (X4)", () => {
  it("grows and shrinks by a tenth, at least 16px", () => {
    expect(stepImageWidth(600, true, 2000)).toBe(660);
    expect(stepImageWidth(600, false, 2000)).toBe(540);
    expect(stepImageWidth(100, true, 2000)).toBe(116);
    expect(stepImageWidth(100, false, 2000)).toBe(84);
  });

  it("never shrinks below the minimum", () => {
    expect(stepImageWidth(IMAGE_MIN_WIDTH, false, 2000)).toBe(IMAGE_MIN_WIDTH);
    expect(stepImageWidth(50, false, 2000)).toBe(IMAGE_MIN_WIDTH);
  });

  it("never grows past the width available, nor past the stored maximum", () => {
    expect(stepImageWidth(700, true, 720)).toBe(720);
    expect(stepImageWidth(720, true, 720)).toBe(720);
    expect(stepImageWidth(3900, true, 9000)).toBe(IMAGE_MAX_PIXELS);
  });

  it("brings a picture wider than the editor back inside it", () => {
    expect(stepImageWidth(1200, true, 700)).toBe(700);
  });

  it("keeps the minimum reachable in a column narrower than it", () => {
    expect(stepImageWidth(60, true, 20)).toBe(IMAGE_MIN_WIDTH);
  });
});

describe("isAllowedImageSrc (owner isolation & safe URL shape)", () => {
  it("allows only matching app attachment URLs", () => {
    expect(isAllowedImageSrc("/api/files/12?owner=note")).toBe(true);
    expect(isAllowedImageSrc("/api/files/12?owner=daily-activity")).toBe(true);
    expect(isAllowedImageSrc("/api/files/12?owner=note", "note")).toBe(true);
    expect(isAllowedImageSrc("/api/files/12?owner=daily-activity", "daily-activity")).toBe(true);
  });

  it("refuses cross-owner URLs, external URLs, data URLs, and ambiguous paths", () => {
    expect(isAllowedImageSrc("/api/files/12?owner=daily-activity", "note")).toBe(false);
    expect(isAllowedImageSrc("/api/files/12?owner=note", "daily-activity")).toBe(false);
    expect(isAllowedImageSrc("/api/files/0?owner=note")).toBe(false);
    expect(isAllowedImageSrc("/api/files/12?owner=note&extra=1")).toBe(false);
    expect(isAllowedImageSrc("https://evil.example/a.png")).toBe(false);
    expect(isAllowedImageSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isAllowedImageSrc(undefined)).toBe(false);
  });
});
