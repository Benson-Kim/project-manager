"use client";

import { listEmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { Toolbar } from "@/components/ui/toolbar";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ListPager } from "@/components/ui/data-view/list-pager";
import { UrlFilter } from "@/components/ui/data-view/list-filter";
import { SortArrows, sortLabel } from "@/components/ui/data-view/sort-arrows";
import { TONES } from "@/components/ui/tones";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { ariaSort, type HeaderSort } from "@/components/ui/data-view/sorting";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { formatDate } from "@/lib/format";
import { nextSortDir, type SortDir } from "@/lib/list-params";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { personLabel } from "@/modules/people/schemas/person-ref";
import { productTiles, type ProductCatalog } from "../domain/product-register";
import {
  PRODUCT_STATUSES,
  PRODUCT_TYPES,
  type ProductDescription,
  type ProductStatus,
  type ProductSummary,
} from "../schemas/product-description";
import type { PickerOption } from "./picker-option";
import { ProductDescriptionSheet } from "./product-description-sheet";

const L = governanceMessages.products;

const STATUS_TONE: Record<ProductStatus, string> = {
  Planned: TONES.gray.badge,
  "In development": TONES.blue.badge,
  "In quality review": TONES.orange.badge,
  Approved: TONES.green.badge,
};

function FixedOptions({ options }: { options: { value: string; label: string }[] }) {
  return options.map((option) => (
    <option key={option.value} value={option.value}>
      {option.label}
    </option>
  ));
}

function SortableHeader({
  label,
  token,
  current,
  onSort,
}: {
  label: string;
  token: string;
  current: { sort?: string; dir: SortDir };
  onSort: (token: string, dir: SortDir) => void;
}) {
  const state: HeaderSort = {
    active: current.sort === token ? current.dir : null,
    next: nextSortDir(token, current),
  };
  const name = sortLabel(label, state);
  return (
    <th scope="col" aria-sort={ariaSort(state)} className="px-4 py-2 font-semibold">
      <button
        type="button"
        aria-label={name}
        title={name}
        data-testid={`product-sort-${token}`}
        data-sort={state.active ?? "none"}
        onClick={() => onSort(token, state.next)}
        className="inline-flex items-center gap-1 uppercase hover:text-ink"
      >
        {label}
        <SortArrows state={state} />
      </button>
    </th>
  );
}

/**
 * The product register: the tiles, the filters, one page of descriptions and the sheet that
 * makes or changes one. The page reads one page from the server; the tiles count the whole
 * project, so they hold whatever the filters show.
 */
export function ProductRegisterView({
  projectId,
  rows,
  summary,
  totalCount,
  page,
  pageSize,
  sort,
  catalog,
  described,
  stages,
  filtersActive,
  canCreate,
  canEdit,
  canDelete,
}: {
  projectId: number;
  rows: ProductDescription[];
  summary: ProductSummary;
  totalCount: number;
  page: number;
  pageSize: number;
  /** The order the page was read in, as the URL asks for it. */
  sort: { sort?: string; dir: SortDir };
  catalog: ProductCatalog;
  /** Every product of the project that has a description, on any page. */
  described: number[];
  stages: PickerOption[];
  filtersActive: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const { update } = useListUrlState();
  const [editing, setEditing] = useState<ProductDescription | "new" | null>(null);
  const describedSet = useMemo(() => new Set(described), [described]);
  const labels = useMemo(
    () => new Map(catalog.products.map((product) => [product.id, product.label])),
    [catalog],
  );
  const workPackages = useMemo(
    () => new Map(catalog.workPackages.map((wp) => [wp.id, wp.label])),
    [catalog],
  );
  const tiles = productTiles(summary, totalCount, L.tiles);
  const pages = Math.max(1, Math.ceil(totalCount / pageSize));
  const item = editing === "new" ? null : editing;
  const onSort = (token: string, dir: SortDir) => update({ sort: token, dir });

  return (
    <>
      <PageHeader
        title={L.title}
        action={
          canCreate ? (
            <Button
              type="button"
              variant="secondary"
              data-testid="new-product"
              onClick={() => setEditing("new")}
            >
              {L.newItem}
            </Button>
          ) : undefined
        }
      />
      <div data-testid="product-register" className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">{L.intro}</p>

        <section
          aria-label={L.tiles.label}
          className="grid gap-4 rounded-xl border border-line bg-surface-raised p-pad sm:grid-cols-2 lg:grid-cols-4"
        >
          {tiles.map((tile) => (
            <div key={tile.key} data-testid={`product-tile-${tile.key}`} className="flex flex-col">
              <span className="text-sm text-ink-muted">{tile.label}</span>
              <span className="text-3xl font-light tabular-nums text-ink">{tile.value}</span>
              <span className="text-sm text-ink-muted">{tile.note}</span>
            </div>
          ))}
        </section>

        <Toolbar>
          <SearchInput testId="product-search" placeholder={L.search} />
          <UrlFilter
            param="wp"
            label={L.workPackage}
            testId="product-filter-wp"
            allLabel={L.allWorkPackages}
          >
            {() => (
              <FixedOptions
                options={catalog.workPackages.map((wp) => ({
                  value: String(wp.id),
                  label: wp.label,
                }))}
              />
            )}
          </UrlFilter>
          <UrlFilter
            param="status"
            label={L.status}
            testId="product-filter-status"
            allLabel={L.allStatuses}
          >
            {() => (
              <FixedOptions
                options={PRODUCT_STATUSES.map((status) => ({
                  value: status,
                  label: L.statuses[status],
                }))}
              />
            )}
          </UrlFilter>
          <UrlFilter
            param="type"
            label={L.productType}
            testId="product-filter-type"
            allLabel={L.allTypes}
          >
            {() => (
              <FixedOptions
                options={PRODUCT_TYPES.map((type) => ({ value: type, label: L.types[type] }))}
              />
            )}
          </UrlFilter>
          <UrlFilter
            param="stage"
            label={L.stage}
            testId="product-filter-stage"
            allLabel={L.allStages}
          >
            {() => (
              <FixedOptions
                options={stages.map((stage) => ({ value: String(stage.id), label: stage.label }))}
              />
            )}
          </UrlFilter>
        </Toolbar>

        {rows.length === 0 ? (
          <div data-testid="product-register-empty">
            {listEmptyState(filtersActive, catalog.products.length === 0 ? L.noProducts : L.empty)}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted uppercase">
                  <SortableHeader
                    label={L.product}
                    token="ProductName"
                    current={sort}
                    onSort={onSort}
                  />
                  <SortableHeader
                    label={L.productType}
                    token="ProductType"
                    current={sort}
                    onSort={onSort}
                  />
                  <SortableHeader
                    label={L.stage}
                    token="StageName"
                    current={sort}
                    onSort={onSort}
                  />
                  <SortableHeader label={L.owner} token="Owner" current={sort} onSort={onSort} />
                  <th scope="col" className="px-4 py-2 font-semibold">
                    {L.approver}
                  </th>
                  <SortableHeader
                    label={L.targetDate}
                    token="TargetDate"
                    current={sort}
                    onSort={onSort}
                  />
                  <SortableHeader label={L.status} token="Status" current={sort} onSort={onSort} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const name = labels.get(row.keyDeliverableId) ?? row.productName;
                  const wp =
                    row.workPackageId !== null ? workPackages.get(row.workPackageId) : null;
                  return (
                    <tr
                      key={row.productDescriptionId}
                      data-testid="product-row"
                      className="border-t border-line align-top"
                    >
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          className="text-left font-medium text-ink underline-offset-2 hover:underline"
                          aria-label={L.edit(name)}
                          onClick={() => setEditing(row)}
                        >
                          {name}
                        </button>
                        {wp && wp !== name ? (
                          <span className="block text-xs text-ink-muted">{wp}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-ink">{L.types[row.productType]}</td>
                      <td className="px-4 py-2 text-ink">{row.stageName ?? L.noStage}</td>
                      <td className="px-4 py-2 text-ink">
                        {personLabel(row.ownerPersonName, row.ownerName) ?? L.notSet}
                      </td>
                      <td className="px-4 py-2 text-ink">
                        {personLabel(row.approverPersonName, row.approverName) ?? L.noApprover}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-ink">
                        {formatDate(row.targetDate) || L.notSet}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          data-testid="product-status-pill"
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs leading-5 font-medium whitespace-nowrap ${STATUS_TONE[row.status]}`}
                        >
                          {L.statuses[row.status]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <ListPager page={page} pages={pages} />

        {editing !== null ? (
          <ProductDescriptionSheet
            key={item?.productDescriptionId ?? "new"}
            projectId={projectId}
            item={item}
            open
            catalog={catalog}
            described={describedSet}
            stages={stages}
            canEdit={item ? canEdit : canCreate}
            canDelete={canDelete}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </div>
    </>
  );
}
