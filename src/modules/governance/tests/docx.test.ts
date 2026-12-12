import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildZip, crc32 } from "@/lib/docx/zip";
import { escapeXml, stripIllegalXmlChars } from "@/lib/docx/xml";
import { REPORT_TYPES } from "../schemas/report";
import { renderReportDocx } from "../exports/docx-report";
import {
  draftBodyOf,
  testApprovals,
  testDistribution,
  testReport,
  testRevisions,
  testSettings,
} from "./report-fixture";

/**
 * The Word writer is ours, so the format is ours to get right (ADR-0014). These tests read the
 * archive back the way Word would: every entry's checksum is checked, every part is inflated and
 * parsed as XML, and the eight documents are each rendered to be sure none of them is empty.
 */

/** Read a ZIP back out: path -> bytes, with each entry's CRC checked against its data. */
function readZip(archive: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end, "the archive has an end-of-directory record").toBeGreaterThan(-1);
  const count = archive.readUInt16LE(end + 10);
  let offset = archive.readUInt32LE(end + 16);

  for (let index = 0; index < count; index += 1) {
    expect(archive.readUInt32LE(offset)).toBe(0x02014b50);
    const method = archive.readUInt16LE(offset + 10);
    const crc = archive.readUInt32LE(offset + 16);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const uncompressedSize = archive.readUInt32LE(offset + 24);
    const nameLength = archive.readUInt16LE(offset + 28);
    const localOffset = archive.readUInt32LE(offset + 42);
    const name = archive.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");

    expect(archive.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const extraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + extraLength;
    const stored = archive.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? inflateRawSync(stored) : Buffer.from(stored);

    expect(data.length, `${name} is the size the directory says`).toBe(uncompressedSize);
    expect(crc32(data), `${name} matches its checksum`).toBe(crc);
    entries.set(name, data);
    offset +=
      46 + nameLength + archive.readUInt16LE(offset + 30) + archive.readUInt16LE(offset + 32);
  }
  return entries;
}

/**
 * A strict enough XML reader for a test: it refuses an unescaped `<` or `&` inside text, an
 * unclosed element and a mismatched closing tag — which is every way a bad escape shows itself.
 */
function parseXml(source: string): void {
  const withoutDeclaration = source.replace(/^<\?xml[^?]*\?>\s*/, "");
  const stack: string[] = [];
  const token = /<\/?([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*"[^"<]*")*)\s*(\/?)>/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = token.exec(withoutDeclaration)) !== null) {
    const between = withoutDeclaration.slice(cursor, match.index);
    expect(between.includes("<"), "no bare < in text").toBe(false);
    expect(
      /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(between),
      "no bare & in text",
    ).toBe(false);
    cursor = match.index + match[0].length;

    const name = match[1]!;
    if (match[0].startsWith("</")) {
      expect(stack.pop(), "closing tag matches the open one").toBe(name);
    } else if (match[3] !== "/") {
      stack.push(name);
    }
  }
  expect(withoutDeclaration.slice(cursor).includes("<"), "nothing is left half-written").toBe(
    false,
  );
  expect(stack, "every element is closed").toEqual([]);
}

describe("the ZIP writer", () => {
  it("round-trips a stored and a deflated entry", () => {
    const small = Buffer.from("ab", "utf8");
    const large = Buffer.from("the same sentence over and over. ".repeat(50), "utf8");
    const entries = readZip(
      buildZip([
        { path: "small.txt", data: small },
        { path: "large.txt", data: large },
      ]),
    );
    expect(entries.get("small.txt")).toEqual(small);
    expect(entries.get("large.txt")).toEqual(large);
  });

  it("writes the same bytes twice for the same input", () => {
    const entry = [{ path: "a.txt", data: Buffer.from("same", "utf8") }];
    expect(buildZip(entry)).toEqual(buildZip(entry));
  });

  it("checksums an empty entry too", () => {
    const entries = readZip(buildZip([{ path: "empty.txt", data: Buffer.alloc(0) }]));
    expect(entries.get("empty.txt")!.length).toBe(0);
  });

  it("computes the checksum the format defines", () => {
    expect(crc32(Buffer.from("123456789", "utf8"))).toBe(0xcbf43926);
  });
});

describe("XML escaping", () => {
  it("escapes all five characters", () => {
    expect(escapeXml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &apos;");
  });

  it("drops the characters XML 1.0 cannot carry, and keeps the three it can", () => {
    expect(stripIllegalXmlChars("a\u0000b\u0008c\u001fd")).toBe("abcd");
    expect(stripIllegalXmlChars("a\tb\nc\rd")).toBe("a\tb\nc\rd");
  });

  it("escapes an ampersand once, not twice", () => {
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
  });
});

describe("the Word export", () => {
  it.each(REPORT_TYPES)("renders %s as a readable package", (reportType) => {
    const archive = renderReportDocx(
      testReport(reportType),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    const entries = readZip(archive);

    for (const required of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/_rels/document.xml.rels",
      "word/styles.xml",
      "word/settings.xml",
      "word/numbering.xml",
      "word/header1.xml",
      "word/footer1.xml",
      "word/document.xml",
    ]) {
      expect(entries.has(required), `${required} is in the package`).toBe(true);
    }

    for (const [name, data] of entries) {
      if (name.endsWith(".xml") || name.endsWith(".rels")) parseXml(data.toString("utf8"));
    }

    const document = entries.get("word/document.xml")!.toString("utf8");
    // Every contents line carries the page its section starts on, as a field Word recalculates.
    const bookmarks = [...document.matchAll(/<w:bookmarkStart w:id="\d+" w:name="([^"]+)"\/>/g)];
    const pageRefs = [...document.matchAll(/PAGEREF (\w+) \\h/g)].map((match) => match[1]);
    expect(pageRefs).toEqual(bookmarks.map((match) => match[1]));
    expect(document).toContain('w:leader="dot"');
    expect(entries.get("word/settings.xml")!.toString("utf8")).toContain(
      '<w:updateFields w:val="true"/>',
    );
    expect(document).toContain(`${reportType} for Atlas`);
    expect(document).toContain("Revision history");
    expect(document).toContain("Approvals");
    expect(document).toContain("Distribution");
    expect(document).toContain("Quality criteria");
    // The list at the front, and a line of it that jumps to the section it names.
    expect(document).toContain("Table of contents");
    expect(document).toContain("<w:hyperlink w:anchor=");
    expect(document).toContain("<w:bookmarkStart");
    // Every table repeats its header across a page break.
    expect(document).toContain("<w:tblHeader/>");
    // A4, as the templates are.
    expect(document).toContain('w:w="11906"');
  });

  it("carries a hostile string through without breaking the package", () => {
    const hostile = `Tom & Jerry <script>alert("x")</script> 'quoted' \u0000\u0008 end`;
    const report = testReport("EXR");
    const archive = renderReportDocx(
      {
        ...report,
        title: hostile,
        body: { ...report.body, reportType: "EXR", cause: hostile } as typeof report.body,
      },
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    const document = readZip(archive).get("word/document.xml")!.toString("utf8");
    parseXml(document);
    expect(document).toContain("Tom &amp; Jerry");
    expect(document).toContain("&lt;script&gt;");
    expect(document).not.toContain("\u0000");
  });

  it("prints the snapshot of a final report rather than its live body", () => {
    const report = testReport("LER");
    const frozen = {
      ...draftBodyOf("LER"),
      executiveSummary: "What the board signed",
    };
    const archive = renderReportDocx(
      {
        ...report,
        releaseState: "Final",
        body: { ...draftBodyOf("LER"), executiveSummary: "Edited afterwards" },
        snapshot: { capturedAtUtc: "2026-12-09T00:00:00.000Z", body: frozen },
      },
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    const document = readZip(archive).get("word/document.xml")!.toString("utf8");
    expect(document).toContain("What the board signed");
    expect(document).not.toContain("Edited afterwards");
  });
});
