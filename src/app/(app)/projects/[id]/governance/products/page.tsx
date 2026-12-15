import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams, parseListParams } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { ProductRegisterView } from "@/modules/governance/components/product-register-view";
import { productCatalog } from "@/modules/governance/domain/product-register";
import {
  getProductSummary,
  listAllProductDescriptions,
  listProductDescriptions,
} from "@/modules/governance/repository/product-descriptions";
import { listProjectStages } from "@/modules/governance/repository/stages-tolerances";
import {
  PRODUCT_DESCRIPTION_SORT,
  PRODUCT_PAGE_SIZE,
  productFiltersSchema,
} from "@/modules/governance/schemas/product-description";
import { getWbs } from "@/modules/key-deliverables/repository/key-deliverables";
import { buildWbs } from "@/modules/key-deliverables/schemas/wbs";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.products.title} — ${messages.app.name}`,
};

/**
 * Governance -> Product register (ADR-0094). Like the quality register it exists only while the
 * project runs under PRINCE2. One page of descriptions is read, filtered and sorted in SQL; the
 * tiles are counted over the whole project.
 */
export default async function GovernanceProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const project = await orNotFound(getProjectCached(projectId, session.userId));
  if (project.GovernanceMode !== "PRINCE2") notFound();

  const raw = await searchParams;
  const listParams = parseListParams(raw, PRODUCT_DESCRIPTION_SORT);
  const filters = productFiltersSchema.parse(flattenSearchParams(raw));

  const [rows, summary, all, stages, wbs, allows] = await Promise.all([
    listProductDescriptions(projectId, session.userId, listParams, filters),
    getProductSummary(projectId, session.userId),
    listAllProductDescriptions(projectId, session.userId),
    listProjectStages(projectId, session.userId),
    getWbs(projectId, session.userId),
    getProjectPermissions(projectId, session.userId),
  ]);
  if (!allows("governance:read")) notFound();

  const filtersActive = Boolean(
    listParams.q || filters.status || filters.type || filters.stage || filters.wp,
  );

  return (
    <>
      <PageHeader title={messages.governance.products.title} />
      <div className="mt-3">
        <ProductRegisterView
          projectId={projectId}
          rows={rows}
          summary={summary}
          totalCount={rows[0]?.totalCount ?? 0}
          page={listParams.page}
          pageSize={PRODUCT_PAGE_SIZE}
          sort={{
            sort: listParams.sort ?? PRODUCT_DESCRIPTION_SORT.default ?? undefined,
            dir: listParams.dir,
          }}
          catalog={productCatalog(buildWbs(wbs.items))}
          described={all.map((row) => row.keyDeliverableId)}
          stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
          filtersActive={filtersActive}
          canCreate={allows("governance:create")}
          canEdit={allows("governance:update")}
          canDelete={allows("governance:delete")}
        />
      </div>
    </>
  );
}
