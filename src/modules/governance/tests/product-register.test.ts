import { describe, expect, it } from "vitest";
import { buildWbs, type WbsItem } from "@/modules/key-deliverables/schemas/wbs";
import { messages } from "@/lib/messages";
import {
  productCatalog,
  withAddedProducts,
  productChoices,
  productTiles,
  workPackagesWithChoices,
} from "../domain/product-register";
import {
  buildReportDraftFromRegisters,
  emptySources,
  type SourceDeliverable,
} from "../domain/report-prefill";
import {
  ACCEPTANCE_CRITERIA_MAX,
  EMPTY_PRODUCT_SUMMARY,
  approvedPercent,
  createProductDescriptionInput,
  deleteProductDescriptionInput,
  productDescriptionRowSchema,
  productFiltersSchema,
  updateProductDescriptionInput,
} from "../schemas/product-description";

const L = messages.governance.products;

const base = {
  projectId: "7",
  keyDeliverableId: "12",
  ownerName: "Ada Lovelace",
  acceptanceCriteria: "Signed off by the board",
};

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.join("."));

describe("a new product description", () => {
  it("reads the sheet's strings, with Specialist and Planned when left alone", () => {
    const parsed = createProductDescriptionInput.parse({ ...base, targetDate: "2026-12-22" });
    expect(parsed).toMatchObject({
      projectId: 7,
      keyDeliverableId: 12,
      productType: "Specialist",
      status: "Planned",
      stageId: null,
      ownerPersonId: null,
      ownerName: "Ada Lovelace",
      approverPersonId: null,
      approverName: null,
      qualityMethod: null,
      acceptanceCriteria: "Signed off by the board",
    });
    expect(parsed.targetDate?.toISOString().slice(0, 10)).toBe("2026-12-22");
  });

  it("needs a product, someone answerable for it and acceptance criteria", () => {
    const result = createProductDescriptionInput.safeParse({
      projectId: "7",
      keyDeliverableId: "",
      ownerName: "  ",
      acceptanceCriteria: " ",
    });
    expect(issues(result).sort()).toEqual(["acceptanceCriteria", "keyDeliverableId", "ownerName"]);
  });

  it("takes a directory person as the owner in place of a typed name, never both", () => {
    const parsed = createProductDescriptionInput.parse({
      ...base,
      ownerName: "",
      ownerPersonId: "5",
    });
    expect(parsed).toMatchObject({ ownerPersonId: 5, ownerName: null });
  });

  it("refuses a status or type the register does not know, a day that is not one, and criteria too long", () => {
    expect(
      issues(createProductDescriptionInput.safeParse({ ...base, status: "Baselined" })),
    ).toEqual(["status"]);
    expect(
      issues(createProductDescriptionInput.safeParse({ ...base, productType: "Other" })),
    ).toEqual(["productType"]);
    expect(
      issues(createProductDescriptionInput.safeParse({ ...base, targetDate: "2026-02-30" })),
    ).toEqual(["targetDate"]);
    expect(
      issues(
        createProductDescriptionInput.safeParse({
          ...base,
          acceptanceCriteria: "x".repeat(ACCEPTANCE_CRITERIA_MAX + 1),
        }),
      ),
    ).toEqual(["acceptanceCriteria"]);
  });

  it("drops a field the form does not have, so nothing else reaches the procedure", () => {
    const parsed = createProductDescriptionInput.parse({
      ...base,
      isDeleted: "1",
      createdBy: "1",
      exportUid: "anything",
      visibilityScope: "Internal",
    });
    expect(parsed).not.toHaveProperty("isDeleted");
    expect(parsed).not.toHaveProperty("createdBy");
    expect(parsed).not.toHaveProperty("exportUid");
    expect(parsed).not.toHaveProperty("visibilityScope");
  });
});

describe("changing or deleting a product description", () => {
  it("needs the version the sheet was opened on", () => {
    const { projectId: _, ...fields } = base;
    void _;
    expect(
      issues(updateProductDescriptionInput.safeParse({ ...fields, productDescriptionId: "4" })),
    ).toEqual(["rowVer"]);
    expect(
      updateProductDescriptionInput.parse({ ...fields, productDescriptionId: "4", rowVer: "9" }),
    ).toMatchObject({ productDescriptionId: 4, rowVer: 9, keyDeliverableId: 12 });
    expect(deleteProductDescriptionInput.safeParse({ productDescriptionId: "4" }).success).toBe(
      false,
    );
  });
});

describe("the register's filters", () => {
  it("reads what the URL holds and treats anything else as no filter", () => {
    expect(
      productFiltersSchema.parse({ status: "Approved", type: "Quality", stage: "3", wp: "8" }),
    ).toEqual({ status: "Approved", type: "Quality", stage: 3, wp: 8 });
    expect(
      productFiltersSchema.parse({ status: "Done", type: "x", stage: "-1", wp: "1e99" }),
    ).toEqual({ status: undefined, type: undefined, stage: undefined, wp: undefined });
  });
});

describe("a register row", () => {
  it("names a product the plan no longer names as blank, not missing", () => {
    const row = productDescriptionRowSchema.parse({
      ProductDescriptionId: 1,
      ProjectId: 7,
      KeyDeliverableId: 12,
      ProductName: null,
      PlannedDate: null,
      WorkPackageId: 10,
      ProductType: "Quality",
      StageId: null,
      StageName: null,
      OwnerPersonId: null,
      OwnerPersonName: null,
      OwnerName: "Ada",
      ApproverPersonId: null,
      ApproverPersonName: null,
      ApproverName: null,
      QualityMethod: null,
      TargetDate: "2026-12-22T00:00:00.000Z",
      Status: "In quality review",
      AcceptanceCriteria: "Signed",
      RowVer: "12",
      TotalCount: 3,
    });
    expect(row).toMatchObject({ productName: "", rowVer: 12, totalCount: 3 });
  });
});

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function item(id: number, parentId: number | null, sortOrder: number, more: Partial<WbsItem> = {}) {
  return {
    id,
    parentId,
    sortOrder,
    name: `Item ${id}`,
    requestedDate: null,
    start: null,
    end: null,
    actualDate: null,
    status: null,
    priority: null,
    color: null,
    isMilestone: false,
    assigneeNames: null,
    assignees: [],
    requirements: [],
    budget: null,
    note: null,
    rowVer: id,
    ...more,
  } satisfies WbsItem;
}

/** 1 Design (1.1 Plans, 1.2 Permits (1.2.1 Fees)), 2 Survey with nothing under it */
const plan = () =>
  buildWbs([
    item(1, null, 0, { name: "Design" }),
    item(11, 1, 0, { name: "Plans", end: day("2026-12-22") }),
    item(12, 1, 1, { name: "Permits" }),
    item(121, 12, 0, { name: "Fees" }),
    item(2, null, 1, { name: "Survey", end: day("2027-01-08") }),
  ]);

describe("the plan as the register reads it", () => {
  it("offers every top-level item as a work package, and every item under one as a product", () => {
    const catalog = productCatalog(plan());
    expect(catalog.workPackages).toEqual([
      { id: 1, label: "1 Design" },
      { id: 2, label: "2 Survey" },
    ]);
    expect(catalog.products).toEqual([
      { id: 11, label: "1.1 Plans", workPackageId: 1, plannedDate: "2026-12-22" },
      { id: 12, label: "1.2 Permits", workPackageId: 1, plannedDate: null },
      { id: 121, label: "1.2.1 Fees", workPackageId: 1, plannedDate: null },
      { id: 2, label: "2 Survey", workPackageId: 2, plannedDate: "2027-01-08" },
    ]);
  });

  it("offers only products not yet described, keeping the one being edited", () => {
    const catalog = productCatalog(plan());
    const described = new Set([11, 2]);
    expect(productChoices(catalog, 1, described, null).map((p) => p.id)).toEqual([12, 121]);
    expect(productChoices(catalog, 1, described, 11).map((p) => p.id)).toEqual([11, 12, 121]);
    expect(productChoices(catalog, null, new Set(), null)).toHaveLength(4);
  });

  it("offers a product added from the sheet until the plan itself holds it", () => {
    const catalog = productCatalog(plan());
    const added = [
      { id: 13, label: "Tests", workPackageId: 1, plannedDate: "2027-02-01" },
      { id: 3, label: "Handover", workPackageId: 3, plannedDate: null },
    ];
    const merged = withAddedProducts(catalog, added);
    expect(productChoices(merged, 1, new Set([11, 12, 121]), null)).toEqual([added[0]]);
    expect(merged.workPackages.at(-1)).toEqual({ id: 3, label: "Handover" });
    expect(withAddedProducts(merged, added)).toBe(merged);
  });

  it("offers only the work packages that still have a product to describe", () => {
    const catalog = productCatalog(plan());
    expect(workPackagesWithChoices(catalog, new Set([2]), null).map((wp) => wp.id)).toEqual([1]);
    expect(workPackagesWithChoices(catalog, new Set([2]), 2).map((wp) => wp.id)).toEqual([1, 2]);
    expect(workPackagesWithChoices(catalog, new Set([11, 12, 121, 2]), null)).toEqual([]);
  });
});

describe("the tiles above the register", () => {
  const text = {
    total: L.tiles.total,
    shown: L.tiles.shown,
    approved: L.tiles.approved,
    approvedOf: L.tiles.approvedOf,
    inReview: L.tiles.inReview,
    awaiting: L.tiles.awaiting,
    split: L.tiles.split,
    quality: L.tiles.quality,
  };

  it("count the whole register whatever the page shows", () => {
    const tiles = productTiles(
      { total: 8, approved: 3, inQualityReview: 2, specialist: 5, management: 2, quality: 1 },
      4,
      text,
    );
    expect(tiles.map((tile) => [tile.key, tile.value])).toEqual([
      ["total", "8"],
      ["approved", "38%"],
      ["inReview", "2"],
      ["split", "5 / 2"],
    ]);
    expect(tiles[0]?.note).toBe(L.tiles.shown(4));
    expect(tiles[1]?.note).toBe(L.tiles.approvedOf(3, 8));
    expect(tiles[3]?.note).toBe(L.tiles.quality(1));
  });

  it("show nothing approved, not a division by nothing, on an empty register", () => {
    expect(approvedPercent(EMPTY_PRODUCT_SUMMARY)).toBeNull();
    expect(productTiles(EMPTY_PRODUCT_SUMMARY, 0, text)[1]?.value).toBe("0%");
  });
});

describe("a report draft reading the register", () => {
  const product = (over: Partial<SourceDeliverable> = {}): SourceDeliverable => ({
    workPackageId: 1,
    reference: "1.1",
    name: "Plans",
    status: "In progress",
    notes: "",
    stageId: null,
    isWorkPackage: false,
    isMilestone: false,
    actualDate: null,
    deadline: "2026-12-22",
    ...over,
  });
  const draft = (deliverables: SourceDeliverable[]) => {
    const body = buildReportDraftFromRegisters("HGR", {
      ...emptySources("Atlas"),
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      deliverables,
    });
    if (body.reportType !== "HGR") throw new Error("wrong body");
    return body;
  };

  it("states a described product's status and target date in place of the plan's status", () => {
    const body = draft([
      product({ description: { status: "In quality review", targetDate: "2026-12-22" } }),
      product({ reference: "1.2", description: { status: "In development", targetDate: null } }),
      product({ reference: "1.3" }),
    ]);
    expect(body.nextPeriodProducts.map((line) => [line.reference, line.status])).toEqual([
      ["1.1", "In quality review (target 2026-12-22)"],
      ["1.2", "In development"],
      ["1.3", "In progress"],
    ]);
  });

  it("leaves a product approved in the register out of the next period's work", () => {
    const body = draft([
      product({ description: { status: "Approved", targetDate: null } }),
      product({ reference: "1.2" }),
    ]);
    expect(body.nextPeriodProducts.map((line) => line.reference)).toEqual(["1.2"]);
  });
});
