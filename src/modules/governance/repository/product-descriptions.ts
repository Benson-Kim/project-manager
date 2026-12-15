import { execProc } from "@/lib/db";
import { toProcListParams, type ListParams } from "@/lib/list-params";
import { personRef } from "@/modules/people/schemas/person-ref";
import {
  EMPTY_PRODUCT_SUMMARY,
  PRODUCT_PAGE_SIZE,
  productDescriptionRowSchema,
  productSummaryRowSchema,
  type CreateProductDescriptionParsed,
  type DeleteProductDescriptionParsed,
  type ProductDescription,
  type ProductFilters,
  type ProductSummary,
  type UpdateProductDescriptionParsed,
} from "../schemas/product-description";
import { readAllPages } from "./paging";

/**
 * The product register's repository (ADR-0094): stored procedures only, every row zod-parsed at
 * the boundary. The procs decide who may write (the project's Manager, as for the quality
 * register) and which products the actor may see.
 */

function readPage(
  projectId: number,
  actorUserId: number,
  params: ListParams,
  filters: ProductFilters,
  pageSize: number,
): Promise<{ TotalCount?: number }[]> {
  return execProc<{ TotalCount?: number }>("usp_ProductDescription_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    ...toProcListParams(params, pageSize),
    Status: filters.status ?? null,
    ProductType: filters.type ?? null,
    StageId: filters.stage ?? null,
    WorkPackageId: filters.wp ?? null,
  });
}

/** One page of the register, filtered, searched and sorted in SQL. */
export async function listProductDescriptions(
  projectId: number,
  actorUserId: number,
  params: ListParams,
  filters: ProductFilters,
  pageSize: number = PRODUCT_PAGE_SIZE,
): Promise<ProductDescription[]> {
  const rows = await readPage(projectId, actorUserId, params, filters, pageSize);
  return rows.map((row) => productDescriptionRowSchema.parse(row));
}

/** Every description of the project, for the registers and reports that read them all. */
export async function listAllProductDescriptions(
  projectId: number,
  actorUserId: number,
): Promise<ProductDescription[]> {
  const rows = await readAllPages(
    (page, pageSize) =>
      readPage(projectId, actorUserId, { q: undefined, dir: "asc", page }, {}, pageSize),
    100,
  );
  return rows.map((row) => productDescriptionRowSchema.parse(row));
}

export async function getProductSummary(
  projectId: number,
  actorUserId: number,
): Promise<ProductSummary> {
  const rows = await execProc("usp_ProductDescription_Summary", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return rows[0] ? productSummaryRowSchema.parse(rows[0]) : EMPTY_PRODUCT_SUMMARY;
}

function fieldParams(input: CreateProductDescriptionParsed | UpdateProductDescriptionParsed) {
  const owner = personRef(input.ownerPersonId, input.ownerName);
  const approver = personRef(input.approverPersonId, input.approverName);
  return {
    KeyDeliverableId: input.keyDeliverableId,
    AcceptanceCriteria: input.acceptanceCriteria,
    ProductType: input.productType,
    StageId: input.stageId,
    OwnerPersonId: owner.personId,
    OwnerName: owner.text,
    ApproverPersonId: approver.personId,
    ApproverName: approver.text,
    QualityMethod: input.qualityMethod,
    TargetDate: input.targetDate,
    Status: input.status,
  };
}

export interface SavedProductDescription {
  productDescriptionId: number;
  rowVer: number;
}

const savedOf = (row: Record<string, unknown> | undefined): SavedProductDescription => ({
  productDescriptionId: Number(row?.ProductDescriptionId),
  rowVer: Number(row?.RowVer),
});

export async function createProductDescription(
  input: CreateProductDescriptionParsed,
  actorUserId: number,
  exportUid: string | null = null,
): Promise<SavedProductDescription> {
  const rows = await execProc<Record<string, unknown>>("usp_ProductDescription_Create", {
    ProjectId: input.projectId,
    ...fieldParams(input),
    ExportUid: exportUid,
    ActorUserId: actorUserId,
  });
  return savedOf(rows[0]);
}

export async function updateProductDescription(
  input: UpdateProductDescriptionParsed,
  actorUserId: number,
): Promise<SavedProductDescription> {
  const rows = await execProc<Record<string, unknown>>("usp_ProductDescription_Update", {
    ProductDescriptionId: input.productDescriptionId,
    RowVer: input.rowVer,
    ...fieldParams(input),
    ActorUserId: actorUserId,
  });
  return savedOf(rows[0]);
}

export async function deleteProductDescription(
  input: DeleteProductDescriptionParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_ProductDescription_Delete", {
    ProductDescriptionId: input.productDescriptionId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}
