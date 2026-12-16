import { RecordAttachments } from "@/modules/file-storage/components/record-attachments";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { CanvasLink } from "@/modules/requirements/components/canvas/canvas-link";
import { TransferControls } from "@/modules/transfer/components/transfer-controls";
import {
  importRequirementsAction,
  previewRequirementsImportAction,
} from "@/modules/requirements/actions/transfer";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams, initialViewOf, parseListParams } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { buildNewEntityHref, guardProjectScope } from "@/lib/project-page-helpers";
import { withNonOutageFallback } from "@/lib/fallback";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNotFound, orNull } from "@/lib/row-access";
import { listDeliverableOptions } from "@/modules/key-deliverables/repository/key-deliverables";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { RequirementSheet } from "@/modules/requirements/components/requirement-sheet";
import { RequirementsView } from "@/modules/requirements/components/requirements-view";
import { newRequirementType, registerType } from "@/modules/requirements/components/register-model";
import {
  getRequirementById,
  listLinkRules,
  listRequirementOptions,
  listRequirements,
  listRequirementLinks,
} from "@/modules/requirements/repository/requirements";
import { parseValidatesParam } from "@/modules/requirements/schemas/requirement-form";
import { parseProjectId } from "../project-id";
import { REQUIREMENT_SORT } from "@/modules/requirements/schemas/requirement";
import { parseChoiceFilter } from "@/modules/requirements/schemas/register-columns";
import {
  listColumnLabels,
  listRegisterColumns,
} from "@/modules/requirements/repository/register-columns";

export const metadata: Metadata = {
  title: `${messages.requirements.title} — ${messages.app.name}`,
};

/**
 * The project's requirement register (ADR-0037) — composition root: it loads the requirements
 * module's list and the key-deliverables module's picker options, and passes both as plain props,
 * so neither module imports the other. ?type= filters and starts a new row's type; ?id=<n>|new
 * opens the sheet; ?validates= carries the merge's selected needs into a new solution; ?parent=
 * carries the requirement a new sub-requirement goes under (ADR-0048), which also fixes its type.
 * Default sort: catalog type order, then the tree path (BR-1, BR-1.1, SR-1, FR-1…).
 */
export default async function RequirementsPage({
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

  const raw = await searchParams;
  const flat = flattenSearchParams(raw);
  const listParams = parseListParams(raw, REQUIREMENT_SORT);
  const filterType = registerType(flat.type);
  const choiceFilter = parseChoiceFilter(flat.cf);

  const isNew = flat.id === "new";
  const selectedId = !isNew && flat.id ? Number(flat.id) : null;
  const sheetOpen = isNew || (selectedId !== null && Number.isInteger(selectedId));

  const parentId = isNew && flat.parent ? Number(flat.parent) : null;
  const wantsParent = parentId !== null && Number.isInteger(parentId) && parentId > 0;

  const [
    rows,
    preference,
    selectedRaw,
    linksRaw,
    parentRaw,
    allows,
    deliverableOptions,
    linkOptions,
    linkRules,
    labels,
    registerColumns,
  ] = await Promise.all([
    orNotFound(
      listForView(listParams, (p, size) =>
        listRequirements(p, session.userId, projectId, filterType, size, choiceFilter),
      ),
    ),
    withNonOutageFallback(
      getListPreference(session.userId, "requirements"),
      "requirements.listPref",
      null,
    ),
    selectedId && Number.isInteger(selectedId) && selectedId > 0
      ? orNull(getRequirementById(selectedId, session.userId))
      : null,
    selectedId && Number.isInteger(selectedId) && selectedId > 0
      ? orNull(listRequirementLinks(selectedId, session.userId))
      : null,
    // Only read when a sub-requirement is actually being created; the sheet names the parent and
    // takes its type from it, so a bad ?parent= must read as not found rather than as a root.
    wantsParent ? orNull(getRequirementById(parentId, session.userId)) : null,
    getProjectPermissions(projectId, session.userId),
    orNotFound(listDeliverableOptions(projectId, session.userId)),
    // Only the sheet picks the requirements a new link points at.
    sheetOpen ? orNotFound(listRequirementOptions(projectId, session.userId)) : [],
    // The sheet's pickers and the bulk bar's merge link both read these.
    listLinkRules(session.userId),
    orNotFound(listColumnLabels(projectId, session.userId)),
    orNotFound(listRegisterColumns(projectId, session.userId)),
  ]);
  if (!allows("requirements:read")) notFound();

  // A deep link to a requirement from another project is treated as not found.
  const selected = guardProjectScope(selectedRaw, projectId);
  const initialParent = guardProjectScope(parentRaw, projectId);

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("requirements:create");
  const canEdit = allows("requirements:update");
  const canDelete = allows("requirements:delete");
  const filtersActive = Boolean(listParams.q) || filterType !== null || choiceFilter !== null;

  const newRequirementLink = (
    <Link
      // Without dropping ?parent=, the header's own link would open a new row under whatever
      // sub-requirement was last added. This link always creates a root requirement.
      href={buildNewEntityHref(`/projects/${projectId}/requirements`, {
        ...flat,
        parent: undefined,
      })}
      data-testid="new-requirement"
      className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
    >
      {messages.requirements.newRequirement}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={messages.requirements.title}
        action={
          <div className="flex flex-wrap gap-2">
            <CanvasLink projectId={projectId} />
            <TransferControls
              projectId={projectId}
              module="requirements"
              canImport={canCreate}
              preview={previewRequirementsImportAction}
              apply={importRequirementsAction}
            />
            {canCreate ? newRequirementLink : null}
          </div>
        }
      />
      <div className="mt-3 flex flex-1 flex-col">
        <RequirementsView
          projectId={projectId}
          canCreate={canCreate}
          canPackage={allows("boards:create")}
          rows={rows}
          totalCount={totalCount}
          page={listParams.page}
          initialView={initialViewOf(listParams.view, preference?.viewMode)}
          layout={preference?.layout}
          filtersActive={filtersActive}
          filterType={filterType}
          deliverableOptions={deliverableOptions}
          linkRules={linkRules}
          newRequirementAction={canCreate ? newRequirementLink : undefined}
          labels={labels}
          registerColumns={registerColumns}
          choiceFilter={choiceFilter}
          canManageColumns={{ create: canCreate, update: canEdit, delete: canDelete }}
        />
      </div>
      <RequirementSheet
        requirement={selected}
        links={selected ? (linksRaw ?? []) : []}
        isNew={isNew && canCreate}
        projectId={projectId}
        initialType={initialParent?.RequirementType ?? newRequirementType(filterType)}
        initialValidates={parseValidatesParam(flat.validates)}
        initialParent={initialParent}
        linkOptions={linkOptions}
        linkRules={linkRules}
        deliverableOptions={deliverableOptions}
        canEdit={isNew ? canCreate : canEdit}
        attachments={
          selected ? (
            <RecordAttachments
              owner="requirement"
              ownerId={selected.RequirementId}
              actorUserId={session.userId}
              canEdit={canEdit}
            />
          ) : null
        }
        canDelete={canDelete}
      />
    </>
  );
}
