import { z } from "zod";

const optionalInt = z
  .preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : v),
    z.coerce.number().int().nullable(),
  )
  .optional()
  .default(null);

const optionalNonNegInt = z
  .preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : v),
    z.coerce.number().int().nonnegative().nullable(),
  )
  .optional()
  .default(null);

const optionalPositiveInt = z
  .preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : v),
    z.coerce.number().int().positive().nullable(),
  )
  .optional()
  .default(null);

const optionalDate = z
  .preprocess(
    (v) => (v === null || v === undefined || v === "" ? null : v),
    z.coerce.date().nullable(),
  )
  .optional()
  .default(null);

export const COLLISION_KINDS = ["name", "unique", "active_sprint", "chair"] as const;
export type CollisionKind = (typeof COLLISION_KINDS)[number];

export const recycleBinItemSchema = z.object({
  EntityName: z.string().min(1),
  EntityId: z.coerce.number().int().positive(),
  DisplayName: z.string().nullable().optional().default(null),
  ParentDeleted: z.coerce.boolean().optional().default(false),
  ParentLabel: z.string().nullable().optional().default(null),
  DeletedAtUtc: optionalDate,
  DeletedBy: optionalInt,
  DeletedByName: z.string().nullable().optional().default(null),
  CollisionKind: z.enum(COLLISION_KINDS).nullable().optional().default(null),
  CollisionDetail: z.string().nullable().optional().default(null),
  StoragePath: z.string().nullable().optional().default(null),
  SizeBytes: optionalNonNegInt,
  TotalCount: optionalNonNegInt,
  BlobMissing: z.boolean().optional().default(false),
});

export type RecycleBinItem = z.infer<typeof recycleBinItemSchema>;

export const listRecycleBinInput = z.object({
  projectId: z.coerce.number().int().positive(),
  entityName: z.string().trim().max(128).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListRecycleBinInput = z.input<typeof listRecycleBinInput>;

export const COLLISION_POLICIES = ["refuse", "rename"] as const;
export type CollisionPolicy = (typeof COLLISION_POLICIES)[number];

export const restoreRecycleBinInput = z.object({
  projectId: z.coerce.number().int().positive(),
  entityName: z.string().trim().min(1).max(128),
  entityId: z.coerce.number().int().positive(),
  collisionPolicy: z.enum(COLLISION_POLICIES).default("refuse"),
});
export type RestoreRecycleBinInput = z.input<typeof restoreRecycleBinInput>;

export const restoredRecycleBinRowSchema = z.object({
  EntityName: z.string().optional(),
  EntityId: optionalPositiveInt,
  DisplayName: z.string().nullable().optional().default(null),
});
export type RestoredRecycleBinRow = z.infer<typeof restoredRecycleBinRowSchema>;
