/**
 * CSV for spreadsheet users (FI2 / ADR-0029; Reports reuse it): UTF-8 with a
 * BOM so Excel reads accents, CRLF rows, RFC 4180 quoting. Text that a
 * spreadsheet would run as a formula (starting with = + - @ tab or CR) is
 * prefixed with an apostrophe. Numbers are passed as { number: "1234.50" } and
 * written as-is, so a negative amount stays a number; anything that is not a
 * plain decimal is treated as text.
 */

export type CsvCell = string | number | null | undefined | { number: string };

/** Byte order mark: Excel reads the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

const FORMULA_START = /^(?:[\t\r]|[\s"']*[=+\-@])/;
const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Prefixes text a spreadsheet would run as a formula, before any quoting. */
export function defuseFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function text(value: string): string {
  const safe = defuseFormula(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export interface CsvOptions {
  bom?: boolean;
  lineEnding?: "\r\n" | "\n";
  quoteAll?: boolean;
  trailingNewline?: boolean;
}

function quotedText(value: CsvCell): string {
  if (value === null || value === undefined) return '""';
  const raw =
    typeof value === "number"
      ? Number.isFinite(value)
        ? String(value)
        : ""
      : typeof value === "object"
        ? value.number
        : value;
  const safe = typeof raw === "string" && typeof value !== "number" ? defuseFormula(raw) : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "";
  if (typeof cell === "object") return DECIMAL.test(cell.number) ? cell.number : text(cell.number);
  return text(cell);
}

export function toCsv(
  rows: readonly (readonly CsvCell[])[],
  options: CsvOptions = {},
): string {
  const {
    bom = true,
    lineEnding = "\r\n",
    quoteAll = false,
    trailingNewline = true,
  } = options;
  const formatCell = quoteAll ? quotedText : csvCell;
  const body = rows.map((row) => row.map(formatCell).join(",")).join(lineEnding);
  return `${bom ? BOM : ""}${body}${trailingNewline ? lineEnding : ""}`;
}
