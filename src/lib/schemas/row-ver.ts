import { z } from "zod";

/**
 * Optimistic-concurrency ROWVERSION token returned by stored procedures as
 * `CAST(RowVer AS BIGINT) AS RowVer` and coerced from string/number form inputs.
 */
export const rowVerSchema = z.coerce.number().int().nonnegative();
