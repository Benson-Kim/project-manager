import { describe, expect, it } from "vitest";
import { typeRefusal } from "@/lib/attachment-refusal";
import { messages } from "@/lib/messages";

const { svgNotAllowed } = messages.attachments.errors;

describe("what is said when a file's type is refused", () => {
  it.each([
    { name: "logo.svg" },
    { name: "LOGO.SVG", type: "" },
    { name: "picture", type: "image/svg+xml" },
    { name: "logo.png", type: "image/svg+xml; charset=utf-8" },
  ])("names SVG for %o", (file) => {
    expect(typeRefusal(file, "other")).toBe(svgNotAllowed);
  });

  it.each([{ name: "setup.exe" }, { name: "svg", type: "image/bmp" }])(
    "keeps the usual words for %o",
    (file) => {
      expect(typeRefusal(file, "other")).toBe("other");
    },
  );
});
