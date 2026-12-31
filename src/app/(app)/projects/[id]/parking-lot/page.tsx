import { buttonClass } from "@/components/ui/button-styles";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { withNonOutageFallback } from "@/lib/fallback";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNotFound, orNull } from "@/lib/row-access";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { ParkingLotItemSheet } from "@/modules/parking-lot/components/parking-lot-item-sheet";
import { ParkingLotView } from "@/modules/parking-lot/components/parking-lot-view";
import {
  getParkingLotItemById,
  listParkingLotItems,
} from "@/modules/parking-lot/repository/parking-lot-items";
import {
  PARKING_LOT_LISTS,
  PARKING_LOT_SORT,
} from "@/modules/parking-lot/schemas/parking-lot-item";
import { buildNewEntityHref, guardProjectScope } from "@/lib/project-page-helpers";
import { listStakeholderPickerOptions } from "@/modules/stakeholders/repository/stakeholder-options";
import { parseProjectId } from "../project-id";

export const metadata: Metadata = {
  title: `${messages.parkingLot.title} — ${messages.app.name}`,
};

/**
 * Parking lot list — project-scoped section under
 * /projects/[id]/parking-lot; DataView + search + status filter (managed list, migration 031;
 * a bookmarked ?status=active|resolved still matches, the proc compares case-insensitively);
 * detail/edit in the URL-synced Sheet (?id=<n> | ?id=new, ADR-0010).
 * Default sort: ParkingLotItem asc.
 */
export default async function ParkingLotPage({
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
  const listParams = parseListParams(raw, PARKING_LOT_SORT);
  const effectiveParams = listParams;

  const isNew = flat.id === "new";
  const selectedId = !isNew && flat.id ? Number(flat.id) : null;

  const status = flat.status?.trim() || null;

  const [rows, preference, selectedRaw, allows, lookup, participants] = await Promise.all([
    orNotFound(
      listForView(effectiveParams, (p, size) =>
        listParkingLotItems(p, session.userId, projectId, { status }, size),
      ),
    ),
    withNonOutageFallback(
      getListPreference(session.userId, "parking-lot"),
      "parkingLot.listPref",
      null,
    ),
    selectedId && Number.isInteger(selectedId) && selectedId > 0
      ? orNull(getParkingLotItemById(selectedId, session.userId))
      : null,
    getProjectPermissions(projectId, session.userId),
    loadLookupLists(PARKING_LOT_LISTS, session),
    listStakeholderPickerOptions(projectId, session.userId),
  ]);
  if (!allows("parking-lot:read")) notFound();

  // Cross-project leak guard: deep links to another project's item yield not-found.
  const selected = guardProjectScope(selectedRaw, projectId);

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("parking-lot:create");
  const canEdit = allows("parking-lot:update");
  const canDelete = allows("parking-lot:delete");
  const filtersActive = Boolean(effectiveParams.q || flat.status);

  const newItemLink = (
    <Link
      href={buildNewEntityHref(`/projects/${projectId}/parking-lot`, flat)}
      data-testid="new-parking-lot-item"
      className={buttonClass("secondary")}
    >
      {messages.parkingLot.newItem}
    </Link>
  );

  return (
    <>
      <PageHeader title={messages.parkingLot.title} action={canCreate ? newItemLink : undefined} />
      <LookupListsScope {...lookup}>
        <div className="mt-3 flex flex-col flex-1">
          <ParkingLotView
            projectId={projectId}
            canCreate={canCreate}
            rows={rows}
            totalCount={totalCount}
            page={effectiveParams.page}
            initialView={initialViewOf(effectiveParams.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            newItemAction={canCreate ? newItemLink : undefined}
          />
        </div>
        <ParkingLotItemSheet
          key={selected?.ParkingLotItemId ?? (isNew ? "new" : "closed")}
          item={selected}
          isNew={isNew && canCreate}
          projectId={projectId}
          canEdit={isNew ? canCreate : canEdit}
          canDelete={canDelete}
          participants={participants}
        />
      </LookupListsScope>
    </>
  );
}
