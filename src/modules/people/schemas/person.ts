import { z } from "zod";

/**
 * The people directory (ADR-0085, the first part of ADR-0083): anyone work can be assigned to or
 * who can be away, with or without an account. An account's person follows the account.
 */

export const personRowSchema = z
  .object({
    PersonId: z.number().int().positive(),
    DisplayName: z.string(),
    Email: z.string().nullable(),
    UserId: z.number().int().positive().nullable(),
    IsActive: z.boolean(),
    CanEdit: z.boolean(),
    CanSetTimeOff: z.boolean(),
    IsMe: z.boolean().default(false),
    RowVer: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    personId: row.PersonId,
    name: row.DisplayName,
    email: row.Email,
    userId: row.UserId,
    isActive: row.IsActive,
    canEdit: row.CanEdit,
    canSetTimeOff: row.CanSetTimeOff,
    /** The signed-in person's own entry. */
    isMe: row.IsMe,
    rowVer: row.RowVer,
  }));

export type Person = z.output<typeof personRowSchema>;

const name = z.string().trim().min(1).max(255);
const email = z
  .string()
  .trim()
  .max(255)
  .email()
  .nullish()
  .or(z.literal(""))
  .transform((value) => (value ? value : null));

export const listPeopleInput = z.object({
  search: z.string().trim().max(100).nullish(),
  includeInactive: z.boolean().default(false),
});

export const createPersonInput = z.object({ name, email });
export type CreatePersonInput = z.input<typeof createPersonInput>;

export const updatePersonInput = z.object({
  personId: z.number().int().positive(),
  name,
  email,
  isActive: z.boolean(),
  rowVer: z.coerce.number().int().nonnegative(),
});
export type UpdatePersonInput = z.input<typeof updatePersonInput>;

export const deletePersonInput = z.object({
  personId: z.number().int().positive(),
  rowVer: z.coerce.number().int().nonnegative(),
});
export type DeletePersonInput = z.input<typeof deletePersonInput>;
