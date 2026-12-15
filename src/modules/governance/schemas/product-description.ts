import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import type { ListSort } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { optionalPersonId, personRef } from "@/modules/people/schemas/person-ref";

/**
 * The product register (app.ProductDescription, migration 147, ADR-0094). A product is an item of
 * the work breakdown; the description adds what the plan does not hold. The row schemas mirror
 * the procs' SELECTs; the input schemas are the one validation source for the sheet's FormData and
 * the server actions. Unknown fields are dropped by the schemas, so nothing but these reaches a
 * proc.
 */

export const PRODUCT_TYPES = ["Specialist", "Management", "Quality"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

export const PRODUCT_STATUSES = [
  "Planned",
  "In development",
  "In quality review",
  "Approved",
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const ACCEPTANCE_CRITERIA_MAX = 4000;
export const PRODUCT_QUALITY_METHOD_MAX = 150;
export const PRODUCT_PERSON_MAX = 255;

/** The rows on one page of the register. */
export const PRODUCT_PAGE_SIZE = 25;

/** The sort keys usp_ProductDescription_List honours. */
export const PRODUCT_DESCRIPTION_SORT: ListSort = {
  columns: ["ProductName", "ProductType", "Status", "TargetDate", "StageName", "Owner"],
  default: "ProductName",
};

export const productTypeSchema = z.enum(PRODUCT_TYPES);
export const productStatusSchema = z.enum(PRODUCT_STATUSES);

const L = messages.governance.products;

const rowVer = z.coerce.number().int().nonnegative();
const dbDate = z.coerce.date().nullable();

/** One row of usp_ProductDescription_List. */
export const productDescriptionRowSchema = z
  .object({
    ProductDescriptionId: z.number().int(),
    ProjectId: z.number().int(),
    KeyDeliverableId: z.number().int(),
    ProductName: z.string().nullable(),
    PlannedDate: dbDate,
    WorkPackageId: z.number().int().nullable(),
    ProductType: productTypeSchema,
    StageId: z.number().int().nullable(),
    StageName: z.string().nullable(),
    OwnerPersonId: z.number().int().nullable(),
    OwnerPersonName: z.string().nullable(),
    OwnerName: z.string().nullable(),
    ApproverPersonId: z.number().int().nullable(),
    ApproverPersonName: z.string().nullable(),
    ApproverName: z.string().nullable(),
    QualityMethod: z.string().nullable(),
    TargetDate: dbDate,
    Status: productStatusSchema,
    AcceptanceCriteria: z.string(),
    RowVer: rowVer,
    TotalCount: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    productDescriptionId: row.ProductDescriptionId,
    projectId: row.ProjectId,
    keyDeliverableId: row.KeyDeliverableId,
    productName: row.ProductName ?? "",
    plannedDate: row.PlannedDate,
    workPackageId: row.WorkPackageId,
    productType: row.ProductType,
    stageId: row.StageId,
    stageName: row.StageName,
    ownerPersonId: row.OwnerPersonId,
    ownerPersonName: row.OwnerPersonName,
    ownerName: row.OwnerName,
    approverPersonId: row.ApproverPersonId,
    approverPersonName: row.ApproverPersonName,
    approverName: row.ApproverName,
    qualityMethod: row.QualityMethod,
    targetDate: row.TargetDate,
    status: row.Status,
    acceptanceCriteria: row.AcceptanceCriteria,
    rowVer: row.RowVer,
    totalCount: row.TotalCount,
  }));

export type ProductDescription = z.infer<typeof productDescriptionRowSchema>;

/** The one row of usp_ProductDescription_Summary: the tiles above the register. */
export const productSummaryRowSchema = z
  .object({
    Total: z.coerce.number().int().nonnegative(),
    Approved: z.coerce.number().int().nonnegative(),
    InQualityReview: z.coerce.number().int().nonnegative(),
    Specialist: z.coerce.number().int().nonnegative(),
    Management: z.coerce.number().int().nonnegative(),
    Quality: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    total: row.Total,
    approved: row.Approved,
    inQualityReview: row.InQualityReview,
    specialist: row.Specialist,
    management: row.Management,
    quality: row.Quality,
  }));

export type ProductSummary = z.infer<typeof productSummaryRowSchema>;

export const EMPTY_PRODUCT_SUMMARY: ProductSummary = {
  total: 0,
  approved: 0,
  inQualityReview: 0,
  specialist: 0,
  management: 0,
  quality: 0,
};

/** The approved share as a whole percentage; none when nothing is described yet. */
export function approvedPercent(summary: ProductSummary): number | null {
  return summary.total === 0 ? null : Math.round((summary.approved / summary.total) * 100);
}

/** One row of usp_ProductDescription_ListForTransfer. */
export const productDescriptionTransferRowSchema = z.object({
  ProductDescriptionId: z.number().int(),
  ExportUid: z.string().uuid(),
  DeliverableExportUid: z.string().uuid().nullable(),
  StageExportUid: z.string().uuid().nullable(),
  ProductType: productTypeSchema,
  QualityMethod: z.string().nullable(),
  TargetDate: dbDate,
  Status: productStatusSchema,
  AcceptanceCriteria: z.string(),
  OwnerPersonId: z.number().int().nullable(),
  OwnerName: z.string().nullable(),
  ApproverPersonId: z.number().int().nullable(),
  ApproverName: z.string().nullable(),
  IsDeleted: z.boolean(),
  UpdatedAtUtc: z.coerce.date(),
  RowVer: rowVer,
});

export type ProductDescriptionTransferRow = z.infer<typeof productDescriptionTransferRowSchema>;

// ---------------------------------------------------------------------------
// Inputs: the sheet's FormData strings, or the same values from a caller
// ---------------------------------------------------------------------------

const id = z.coerce.number().int().positive().max(2_147_483_647);

/** A select left on its empty choice is "none". */
const optionalId = z.preprocess(
  (v) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v),
  id.nullable(),
);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));

/** A date box's YYYY-MM-DD, or nothing. */
const optionalDay = z
  .string()
  .trim()
  .nullish()
  .refine((v) => !v || isCalendarDay(v), L.invalidDate)
  .transform((v) => (v ? new Date(v) : null));

const fields = {
  keyDeliverableId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    id.optional(),
  ),
  productType: productTypeSchema.default("Specialist"),
  stageId: optionalId,
  ownerPersonId: optionalPersonId,
  ownerName: optionalText(PRODUCT_PERSON_MAX),
  approverPersonId: optionalPersonId,
  approverName: optionalText(PRODUCT_PERSON_MAX),
  qualityMethod: optionalText(PRODUCT_QUALITY_METHOD_MAX),
  targetDate: optionalDay,
  status: productStatusSchema.default("Planned"),
  acceptanceCriteria: z
    .string()
    .trim()
    .min(1, L.criteriaRequired)
    .max(ACCEPTANCE_CRITERIA_MAX, L.criteriaTooLong),
};

/** The product is required, and so is someone answerable for it. */
function required(
  value: {
    keyDeliverableId?: number;
    ownerPersonId: number | null;
    ownerName: string | null;
  },
  ctx: z.RefinementCtx,
) {
  if (value.keyDeliverableId === undefined)
    ctx.addIssue({ code: "custom", path: ["keyDeliverableId"], message: L.productRequired });
  const owner = personRef(value.ownerPersonId, value.ownerName);
  if (owner.personId === null && owner.text === null)
    ctx.addIssue({ code: "custom", path: ["ownerName"], message: L.ownerRequired });
}

export const createProductDescriptionInput = z
  .object({ projectId: id, ...fields })
  .superRefine(required)
  .transform((value) => ({ ...value, keyDeliverableId: value.keyDeliverableId! }));

export type CreateProductDescriptionParsed = z.infer<typeof createProductDescriptionInput>;

export const updateProductDescriptionInput = z
  .object({ productDescriptionId: id, rowVer, ...fields })
  .superRefine(required)
  .transform((value) => ({ ...value, keyDeliverableId: value.keyDeliverableId! }));

export type UpdateProductDescriptionParsed = z.infer<typeof updateProductDescriptionInput>;

export const deleteProductDescriptionInput = z.object({ productDescriptionId: id, rowVer });

export type DeleteProductDescriptionParsed = z.infer<typeof deleteProductDescriptionInput>;

/** The register's filters, read from the page's URL; anything unknown is no filter. */
export const productFiltersSchema = z.object({
  status: productStatusSchema.optional().catch(undefined),
  type: productTypeSchema.optional().catch(undefined),
  stage: z.coerce.number().int().positive().max(2_147_483_647).optional().catch(undefined),
  wp: z.coerce.number().int().positive().max(2_147_483_647).optional().catch(undefined),
});

export type ProductFilters = z.infer<typeof productFiltersSchema>;
