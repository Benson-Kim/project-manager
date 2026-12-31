import { z } from "zod";
import { rowVerSchema } from "@/lib/schemas/row-ver";

/**
 * The person directory (app.Person). One row per human being this deployment knows, whether or
 * not they can sign in. Nothing here decides access: what a person may do in a project is still
 * their team row's access level, read by the procs.
 */

export const PERSON_NAME_MAX = 200;
export const PERSON_EMAIL_MAX = 320;
export const PERSON_LABEL_MAX = 100;
export const MAX_WEEKLY_HOURS = 168;

const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !/<[A-Za-z!/]/.test(value), "Plain text only");

const optionalPlain = (max: number) =>
  plain(max)
    .nullish()
    .transform((value) => (value ? value : null));

const twoDecimals = (value: number) => Math.round(value * 100) === value * 100;

const hours = z.coerce
  .number()
  .min(0)
  .max(MAX_WEEKLY_HOURS)
  .refine(twoDecimals, "Use at most two decimals");

const optionalRate = z
  .union([z.literal(""), z.coerce.number().min(0).max(9_999_999_999)])
  .nullish()
  .transform((value) => (value === "" || value == null ? null : value))
  .refine((value) => value === null || twoDecimals(value), "Use at most two decimals");

const flag = z
  .union([z.boolean(), z.literal("on"), z.literal("true"), z.literal("false")])
  .transform((value) => value === true || value === "on" || value === "true");

const id = z.coerce.number().int().positive();

const email = z
  .string()
  .trim()
  .max(PERSON_EMAIL_MAX)
  .nullish()
  .transform((value) => (value ? value : null))
  .refine((value) => value === null || z.email().safeParse(value).success, "Enter a valid email");

export const personChoiceSchema = z
  .object({
    PersonId: z.number().int().positive(),
    DisplayName: z.string(),
    Email: z.string().nullable(),
    IsActive: z.coerce.boolean(),
    RoleTitle: z.string().nullable(),
    Department: z.string().nullable(),
  })
  .transform((row) => ({
    personId: row.PersonId,
    displayName: row.DisplayName,
    email: row.Email,
    isActive: row.IsActive,
    roleTitle: row.RoleTitle,
    department: row.Department,
  }));

export type PersonChoice = z.output<typeof personChoiceSchema>;

export const personRowSchema = z
  .object({
    PersonId: z.number().int().positive(),
    DisplayName: z.string(),
    Email: z.string().nullable(),
    UserId: z.number().int().positive().nullable(),
    IsActive: z.coerce.boolean(),
    IsExternal: z.coerce.boolean(),
    RoleTitle: z.string().nullable(),
    Department: z.string().nullable(),
    DefaultWeeklyHours: z.coerce.number(),
    DefaultHourlyRate: z.coerce.number().nullable(),
    CanEdit: z.coerce.boolean().default(false),
    CanSetTimeOff: z.coerce.boolean().default(false),
    IsMe: z.coerce.boolean().default(false),
    RowVer: rowVerSchema,
  })
  .transform((row) => ({
    personId: row.PersonId,
    displayName: row.DisplayName,
    email: row.Email,
    userId: row.UserId,
    isActive: row.IsActive,
    isExternal: row.IsExternal,
    roleTitle: row.RoleTitle,
    department: row.Department,
    defaultWeeklyHours: row.DefaultWeeklyHours,
    defaultHourlyRate: row.DefaultHourlyRate,
    /** The person has no account and the actor added them, or the actor is an Admin. */
    canEdit: row.CanEdit,
    /** The actor may set or remove this person's time off. */
    canSetTimeOff: row.CanSetTimeOff,
    /** The signed-in person's own entry. */
    isMe: row.IsMe,
    rowVer: row.RowVer,
  }));

export type Person = z.output<typeof personRowSchema>;

export const personWriteResultSchema = z
  .object({ PersonId: z.number().int().positive(), RowVer: rowVerSchema })
  .transform((row) => ({ personId: row.PersonId, rowVer: row.RowVer }));

export type PersonWriteResult = z.output<typeof personWriteResultSchema>;

export const listPeopleInput = z.object({
  search: z
    .string()
    .trim()
    .max(PERSON_NAME_MAX)
    .nullish()
    .transform((value) => (value ? value : null)),
  includeInactive: z.boolean().default(false),
});

export type ListPeopleInput = z.input<typeof listPeopleInput>;

const personFields = {
  displayName: plain(PERSON_NAME_MAX).min(1, "Enter a name"),
  email,
  isExternal: flag.default(false),
  roleTitle: optionalPlain(PERSON_LABEL_MAX),
  department: optionalPlain(PERSON_LABEL_MAX),
  defaultWeeklyHours: hours.default(40),
  defaultHourlyRate: optionalRate,
};

/** `reuseByName`: a picker's add; a live person of that name comes back instead of a copy. */
export const createPersonInput = z.object({
  ...personFields,
  reuseByName: z.boolean().default(false),
});

export type CreatePersonInput = z.input<typeof createPersonInput>;

export const updatePersonInput = z.object({ ...personFields, personId: id, rowVer: rowVerSchema });

export type UpdatePersonInput = z.input<typeof updatePersonInput>;

export const personIdInput = z.object({ personId: id });

export const mergePeopleInput = z
  .object({ sourcePersonId: id, targetPersonId: id, rowVer: rowVerSchema })
  .refine((input) => input.sourcePersonId !== input.targetPersonId, {
    message: "Pick two different people",
    path: ["targetPersonId"],
  });

export type MergePeopleInput = z.input<typeof mergePeopleInput>;

export const offboardPreviewRowSchema = z
  .object({
    ProjectId: z.number().int().positive(),
    ProjectName: z.string(),
    EntityName: z.string(),
    OpenCount: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    entityName: row.EntityName,
    openCount: row.OpenCount,
  }));

export type OffboardPreviewRow = z.output<typeof offboardPreviewRowSchema>;

export const offboardInput = z
  .object({
    personId: id,
    reassignments: z
      .array(z.object({ projectId: id, replacementPersonId: id.nullable() }))
      .max(500),
    deactivateUser: z.boolean().default(false),
    rowVer: rowVerSchema,
  })
  .refine((input) => input.reassignments.every((r) => r.replacementPersonId !== input.personId), {
    message: "Pick someone else to take the work",
    path: ["reassignments"],
  })
  .refine(
    (input) =>
      new Set(input.reassignments.map((r) => r.projectId)).size === input.reassignments.length,
    { message: "Each project once", path: ["reassignments"] },
  );

export type OffboardInput = z.input<typeof offboardInput>;
