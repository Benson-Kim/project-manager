import { z } from "zod";

/** SQL Server INT maximum value (2^31 - 1). */
export const INT32_MAX = 2_147_483_647;

const CANONICAL_POSITIVE_INT = /^[1-9]\d{0,9}$/;

/**
 * Strictly parses a canonical positive 32-bit signed integer (`1..2147483647`).
 * Rejects non-digits, leading zeros, decimals, whitespace, NaN, and values > INT32_MAX
 * so invalid route/query IDs never reach SQL Server INT parameters and cause 500s.
 */
export function parsePositiveInt32(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 1 && raw <= INT32_MAX ? raw : null;
  }
  if (typeof raw !== "string") return null;
  if (!CANONICAL_POSITIVE_INT.test(raw)) return null;
  const parsed = Number(raw);
  return parsed >= 1 && parsed <= INT32_MAX ? parsed : null;
}

/** Zod schema for positive 32-bit integer route/query params. */
export const positiveInt32Schema = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = parsePositiveInt32(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "Invalid positive 32-bit integer" });
    return z.NEVER;
  }
  return parsed;
});
