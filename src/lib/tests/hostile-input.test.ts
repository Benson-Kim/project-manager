import { describe, expect, it } from "vitest";

import { parseViewerTimeZone } from "../viewer-day";
import { localPathPasteRanges } from "../rich-text/links";
import { sanitizeRichText } from "../rich-text/sanitize";

/**
 * A browser will hold any cookie value it is given, including one this app never wrote: the
 * viewer's own devtools, an extension, or anything else running on the origin. Every one of them
 * reaches a server render, so none of them may end the render.
 */
describe("a time-zone cookie the app did not write", () => {
  const hostile = [
    "%",
    "%zz",
    "100%",
    "Africa/Nairobi%",
    "%E0%A4%A",
    "%C0%80",
    "a".repeat(5000),
    "../../etc/passwd",
    "Africa/Nairobi; DROP",
    "",
    "   ",
  ];

  for (const raw of hostile) {
    it(`survives ${JSON.stringify(raw.slice(0, 24))}`, () => {
      expect(() => parseViewerTimeZone(raw)).not.toThrow();
    });
  }

  it("still reads a zone the shell wrote", () => {
    expect(parseViewerTimeZone(encodeURIComponent("Africa/Nairobi"))).toBe("Africa/Nairobi");
    expect(parseViewerTimeZone("America/New_York")).toBe("America/New_York");
  });
});

/** A note can be pasted into from anywhere; a log or a spreadsheet column is a normal paste. */
describe("a very large paste", () => {
  it("scans fifty thousand lines well inside a frame", () => {
    const text = Array.from({ length: 50_000 }, (_, i) => `line ${i} of an ordinary log`).join(
      "\n",
    );
    const started = performance.now();
    const ranges = localPathPasteRanges(text);
    const elapsed = performance.now() - started;
    expect(ranges).toEqual([]);
    expect(elapsed).toBeLessThan(250);
  });

  it("finds the paths in a paste that is mostly not paths", () => {
    const text = ["noise", "C:\\Users\\kim\\CIUSS Pilot 2025", "more noise"].join("\r\n");
    expect(localPathPasteRanges(text).map((r) => r.text)).toEqual([
      "C:\\Users\\kim\\CIUSS Pilot 2025",
    ]);
  });
});

/** The size a picture keeps is an attribute the sanitiser bounds, never a style it would parse. */
describe("a picture body that did not come from the editor", () => {
  const src = "/api/files/7?owner=note";
  const img = (attrs: string) => sanitizeRichText(`<p><img src="${src}" ${attrs} /></p>`);

  it("keeps a size the editor could have made", () => {
    expect(img('width="320" height="160"')).toContain('width="320"');
  });

  it("drops a style, a script handler and a srcset", () => {
    const out = img(
      'width="320" style="width:99999px" onerror="alert(1)" srcset="https://evil.test/x 1x"',
    );
    expect(out).not.toContain("style");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("srcset");
    expect(out).not.toContain("evil.test");
  });

  it("drops a size that is not whole pixels", () => {
    for (const bad of [
      'width="50%"',
      'width="320px"',
      'width="-5"',
      'width="0"',
      'width="99999"',
    ]) {
      expect(img(bad)).not.toContain("width=");
    }
  });

  it("refuses a picture whose source is not one of ours", () => {
    expect(
      sanitizeRichText('<p><img src="https://evil.test/track.gif" width="1" /></p>'),
    ).not.toContain("evil.test");
  });
});
