import { describe, expect, it } from "vitest";
import {
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  PdfLimitError,
  PdfWriter,
  pdfString,
  textWidth,
  toWinAnsiText,
  wrapText,
} from "../pdf";

const decode = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

describe("pdf strings (ADR-0030)", () => {
  it("escapes the delimiters, so typed text cannot end a string or add operators", () => {
    expect(pdfString("Réquisition (copie) \\ test")).toBe(
      "(R\\351quisition \\(copie\\) \\\\ test)",
    );
    expect(pdfString(") Tj ET 1 0 0 RG BT (x")).toBe("(\\) Tj ET 1 0 0 RG BT \\(x)");
  });

  it("writes WinAnsi bytes as octal and keeps the file ASCII", () => {
    expect(pdfString("–·€’")).toBe("(\\226\\267\\200\\222)");
    expect(pdfString("a\nb\tc\u0000d")).toBe("(a b c d)");
    expect(pdfString("日本 😀")).toBe("(?? ?)");
  });

  it("maps characters the fonts cannot show", () => {
    expect(toWinAnsiText("Café\u0007 Ω")).toBe("Café  ?");
  });
});

describe("measuring and wrapping", () => {
  it("measures Helvetica widths", () => {
    expect(textWidth("0", 10)).toBeCloseTo(5.56);
    expect(textWidth("é", 10)).toBe(textWidth("e", 10));
    expect(textWidth("W", 10, true)).toBeCloseTo(9.44);
  });

  it("wraps on spaces and breaks only an over-long word", () => {
    const width = Math.max(textWidth("alpha beta", 10), textWidth("gamma delta", 10));
    const lines = wrapText("alpha beta gamma delta", width, 10);
    expect(lines).toEqual(["alpha beta", "gamma delta"]);
    const long = wrapText("x".repeat(40), textWidth("xxxxxxxxxx", 10), 10);
    expect(long.every((l) => textWidth(l, 10) <= textWidth("xxxxxxxxxx", 10))).toBe(true);
    expect(long.join("")).toBe("x".repeat(40));
    expect(wrapText("one\n\ntwo", 500, 10)).toEqual(["one", "", "two"]);
  });

  it("wraps a 4,000-char unbroken word in linear time without hanging", () => {
    const start = performance.now();
    const wrapped = wrapText("W".repeat(4000), 120, 10);
    const elapsedMs = performance.now() - start;
    expect(wrapped.length).toBeGreaterThan(200);
    expect(wrapped.join("")).toBe("W".repeat(4000));
    expect(elapsedMs).toBeLessThan(200);
  });
});

describe("the document", () => {
  it("is a well-formed PDF with a correct cross-reference table", () => {
    const pdf = new PdfWriter({ title: "T (1)", landscape: true, footer: "Foot" });
    pdf.paragraph("Heading", 14, true);
    pdf.table(
      [
        { header: "Name", width: 200 },
        { header: "Amount", width: 80, align: "right" },
      ],
      Array.from({ length: 120 }, (_, i) => [`Row ${i}`, "1,234.56"]),
    );
    const text = decode(pdf.toBytes());
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(text)).toBe(false);
    const pages = Number(/\/Count (\d+)/.exec(text)![1]);
    expect(pages).toBeGreaterThan(1);
    expect(text.match(/\(Amount\) Tj/g)!.length).toBe(pages);
    expect(text).toContain(`(Foot  \\267  ${pages} / ${pages}) Tj`);
    expect(text).toContain("/Title (T \\(1\\))");
    expect(text).not.toMatch(/\/JavaScript|\/JS|\/Launch|\/URI|\/AcroForm|\/EmbeddedFile/);

    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) =>
      expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true),
    );
    for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const start = m.index! + m[0].length;
      expect(text.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe("\nendstream");
    }
  });

  it("runs a row taller than a page on over the next pages, every line above the footer", () => {
    const pdf = new PdfWriter({ title: "Long row" });
    const criteria = Array.from({ length: 700 }, (_, i) => `criterion${i}`).join(" ");
    pdf.table(
      [
        { header: "Ref", width: 60 },
        { header: "Acceptance criteria", width: 140 },
      ],
      [
        ["FR-1", "short"],
        ["FR-2", criteria],
        ["FR-3", "after"],
      ],
    );
    const text = decode(pdf.toBytes());
    const pages = Number(/\/Count (\d+)/.exec(text)![1]);
    expect(pages).toBeGreaterThan(2);
    expect(text.match(/\(Acceptance criteria\) Tj/g)!.length).toBe(pages);
    const baselines = [...text.matchAll(/\/F[12] 8 Tf [\d.]+ ([\d.-]+) Td/g)].map((m) =>
      Number(m[1]),
    );
    expect(Math.min(...baselines)).toBeGreaterThan(36 + 14);
    for (const word of ["criterion0", "criterion350", "criterion699", "(after)"]) {
      expect(text).toContain(word);
    }
  });

  it("enforces MAX_PDF_PAGES and MAX_PDF_BYTES caps", () => {
    expect(MAX_PDF_PAGES).toBe(500);
    expect(MAX_PDF_BYTES).toBe(20 * 1024 * 1024);
    const pdf = new PdfWriter({ title: "Cap" });
    for (let i = 1; i < MAX_PDF_PAGES; i += 1) pdf.newPage();
    expect(() => pdf.newPage()).toThrow(PdfLimitError);
  });
});
