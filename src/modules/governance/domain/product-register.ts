import { formatDate } from "@/lib/format";
import type { Wbs } from "@/modules/key-deliverables/schemas/wbs";
import { approvedPercent, type ProductSummary } from "../schemas/product-description";

/**
 * The product register's reading of the plan (ADR-0094). A work package is a top-level item of the
 * work breakdown, and its products are the items under it, as the report drafts read them. A
 * top-level item with nothing under it is its own product, so a plan with one level still has
 * products to describe.
 */

export interface WorkPackageChoice {
  id: number;
  label: string;
}

export interface ProductChoice {
  id: number;
  label: string;
  workPackageId: number;
  /** The plan's end date, YYYY-MM-DD: the target a new description starts from. */
  plannedDate: string | null;
}

export interface ProductCatalog {
  workPackages: WorkPackageChoice[];
  products: ProductChoice[];
}

const labelOf = (code: string, name: string) => (name.trim() ? `${code} ${name.trim()}` : code);

export function productCatalog(wbs: Wbs): ProductCatalog {
  const workPackageOf = (id: number): number => {
    let node = wbs.nodes.get(id)!;
    while (node.parentId !== null && wbs.nodes.has(node.parentId))
      node = wbs.nodes.get(node.parentId)!;
    return node.item.id;
  };
  const workPackages = wbs.rootIds.map((id) => {
    const node = wbs.nodes.get(id)!;
    return { id, label: labelOf(node.code, node.item.name) };
  });
  const products = wbs.order.flatMap((id) => {
    const node = wbs.nodes.get(id)!;
    if (node.depth === 1 && node.childIds.length > 0) return [];
    return [
      {
        id,
        label: labelOf(node.code, node.item.name),
        workPackageId: workPackageOf(id),
        plannedDate: node.item.end ? formatDate(node.item.end) : null,
      },
    ];
  });
  return { workPackages, products };
}

/**
 * The plan with products just added from the sheet, which the page has not read yet. One added
 * where there was no work package is its own, as a top-level item with nothing under it is.
 */
export function withAddedProducts(
  catalog: ProductCatalog,
  added: readonly ProductChoice[],
): ProductCatalog {
  const known = new Set(catalog.products.map((product) => product.id));
  const fresh = added.filter((product) => !known.has(product.id));
  if (fresh.length === 0) return catalog;
  const own = fresh.filter((product) => product.workPackageId === product.id);
  return {
    workPackages: [...catalog.workPackages, ...own.map(({ id, label }) => ({ id, label }))],
    products: [...catalog.products, ...fresh],
  };
}

/**
 * The products the sheet offers under one work package: those with no description yet, and the
 * one being edited, which keeps its place even though it is described.
 */
export function productChoices(
  catalog: ProductCatalog,
  workPackageId: number | null,
  described: ReadonlySet<number>,
  keep: number | null,
): ProductChoice[] {
  return catalog.products.filter(
    (product) =>
      (workPackageId === null || product.workPackageId === workPackageId) &&
      (product.id === keep || !described.has(product.id)),
  );
}

/** The work packages that still have a product to describe, or hold the one being edited. */
export function workPackagesWithChoices(
  catalog: ProductCatalog,
  described: ReadonlySet<number>,
  keep: number | null,
): WorkPackageChoice[] {
  return catalog.workPackages.filter(
    (wp) => productChoices(catalog, wp.id, described, keep).length > 0,
  );
}

export interface ProductTile {
  key: "total" | "approved" | "inReview" | "split";
  label: string;
  value: string;
  note: string;
}

/** The four tiles above the register, from the project-wide counts and the rows the filters show. */
export function productTiles(
  summary: ProductSummary,
  shown: number,
  text: {
    total: string;
    shown: (count: number) => string;
    approved: string;
    approvedOf: (approved: number, total: number) => string;
    inReview: string;
    awaiting: string;
    split: string;
    quality: (count: number) => string;
  },
): ProductTile[] {
  const percent = approvedPercent(summary);
  return [
    { key: "total", label: text.total, value: String(summary.total), note: text.shown(shown) },
    {
      key: "approved",
      label: text.approved,
      value: percent === null ? "0%" : `${percent}%`,
      note: text.approvedOf(summary.approved, summary.total),
    },
    {
      key: "inReview",
      label: text.inReview,
      value: String(summary.inQualityReview),
      note: text.awaiting,
    },
    {
      key: "split",
      label: text.split,
      value: `${summary.specialist} / ${summary.management}`,
      note: text.quality(summary.quality),
    },
  ];
}
