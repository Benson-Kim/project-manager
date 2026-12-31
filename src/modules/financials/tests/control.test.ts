import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import {
  buildMonitor,
  buildPlan,
  openOrders,
  type CalcLine,
  type CalcSettings,
  type CalcTransaction,
} from "../calc/engine";
import { charterEstimateFrom, comparable, drifts, reconcile } from "../calc/reconciliation";
import {
  commitmentChoices,
  supplierChoices,
  supplierName,
} from "../components/transaction-choices";
import {
  setCharterEstimateInput,
  toEvmSnapshotDto,
  toReconciliationSets,
  type ReconciliationSets,
} from "../schemas/control";
import { createTransactionInput, toSheetDto, updateTransactionInput } from "../schemas/financial";
import { tx, workbookSheetSets } from "./fixtures";

const FC = messages.financialControl;

const settings: CalcSettings = {
  firstFiscalYear: 2023,
  horizonYears: 3,
  escalationMicros: 0n,
  flagThresholdMicros: 100_000n,
};

const calcLine = (
  id: number,
  section: CalcLine["section"],
  amount: number,
  supplierId: number | null,
): CalcLine => ({
  id,
  section,
  taxProfileId: null,
  isRecurrent: false,
  amounts: new Map([[2023, BigInt(amount * 100)]]),
  supplierId,
});

const calcTx = (
  id: number,
  lineId: number,
  amount: number,
  more: Partial<CalcTransaction> = {},
): CalcTransaction => ({
  id,
  lineId,
  fiscalYear: 2023,
  amountCents: BigInt(Math.round(amount * 100)),
  taxRateMicros: 0n,
  ...more,
});

describe("purchase orders in budget monitoring", () => {
  const lines = [
    calcLine(1, "operating", 1000, 5),
    calcLine(2, "capital", 500, null),
    calcLine(3, "other", 100, null),
  ];
  const transactions = [
    calcTx(10, 1, 600, { kind: "committed" }),
    calcTx(11, 1, 250, { commitmentId: 10 }),
    calcTx(12, 1, 100, { supplierId: 7 }),
    calcTx(13, 2, 200, { kind: "committed", supplierId: 7 }),
    calcTx(14, 2, 300, { commitmentId: 13 }),
    calcTx(15, 1, -50, { commitmentId: 10 }),
    calcTx(16, 3, 95, { kind: "committed" }),
  ];
  const monitor = buildMonitor(settings, buildPlan(settings, [], lines), lines, transactions);
  const cell = (lineId: number) => monitor.lines.get(lineId)!.cells[0]!;

  it("leaves each order open by what its invoices have not drawn, never below zero", () => {
    expect(openOrders(transactions)).toEqual(
      new Map([
        [10, 40000n],
        [13, 0n],
        [16, 9500n],
      ]),
    );
  });

  it("splits orders from spending and takes open orders off the available balance", () => {
    expect(cell(1)).toMatchObject({
      budgetBeforeTax: 100000n,
      committedBeforeTax: 60000n,
      spentBeforeTax: 30000n,
      openPoBeforeTax: 40000n,
      balanceBeforeTax: 70000n,
      availableBeforeTax: 30000n,
      status: "ok",
    });
    expect(cell(2)).toMatchObject({ spentBeforeTax: 30000n, openPoBeforeTax: 0n });
  });

  it("flags a line whose open orders leave too little, though nothing is spent yet", () => {
    expect(cell(3)).toMatchObject({ spentBeforeTax: 0n, balanceBeforeTax: 10000n, status: "low" });
    expect(monitor.total.total.openPoBeforeTax).toBe(49500n);
  });

  it("adds spending by supplier: the transaction's own, else the line's, named ones first", () => {
    expect(monitor.suppliers).toEqual([
      expect.objectContaining({
        supplierId: 5,
        spentBeforeTax: 20000n,
        committedBeforeTax: 60000n,
        openPoBeforeTax: 40000n,
      }),
      expect.objectContaining({
        supplierId: 7,
        spentBeforeTax: 10000n,
        committedBeforeTax: 20000n,
      }),
      expect.objectContaining({
        supplierId: null,
        spentBeforeTax: 30000n,
        openPoBeforeTax: 9500n,
      }),
    ]);
  });
});

describe("purchase order rules on the transaction contract", () => {
  const base = { lineId: 8, date: "2024-03-31", amount: "500" };

  it("takes an invoice by default and lets it draw down an order", () => {
    expect(createTransactionInput.parse({ ...base, commitmentId: 3 })).toMatchObject({
      kind: "actual",
      commitmentId: 3,
    });
  });

  it("refuses an order of zero or less, and an order drawn against another", () => {
    const credit = createTransactionInput.safeParse({ ...base, kind: "committed", amount: "-5" });
    expect(credit.success).toBe(false);
    expect(credit.error?.issues[0]).toMatchObject({
      path: ["amount"],
      message: FC.purchaseOrderPositive,
    });
    expect(
      createTransactionInput.safeParse({ ...base, kind: "committed", amount: "0" }).success,
    ).toBe(false);
    const drawn = updateTransactionInput.safeParse({
      ...base,
      transactionId: 9,
      rowVer: 1,
      kind: "committed",
      commitmentId: 3,
    });
    expect(drawn.success).toBe(false);
    expect(drawn.error?.issues[0]?.path).toEqual(["commitmentId"]);
    expect(createTransactionInput.safeParse({ ...base, kind: "loan" }).success).toBe(false);
  });
});

describe("purchase order and supplier choices", () => {
  const sets = workbookSheetSets();
  sets[4] = [
    tx(1, 11, 150, 0.056879),
    tx(8, 11, 500, 0.056879, { TransactionKind: "committed", PurchaseOrderRef: "PO-8" }),
  ];
  sets[7] = [
    {
      SupplierId: 5,
      SupplierName: "Acme",
      ContractStartDate: null,
      ContractEndDate: "2027-03-31",
      IsDeleted: false,
    },
    {
      SupplierId: 6,
      SupplierName: "Old Co",
      ContractStartDate: null,
      ContractEndDate: null,
      IsDeleted: true,
    },
  ];
  const sheet = toSheetDto(sets);

  it("offers the financial's own orders, never the row itself", () => {
    const orders = commitmentChoices(sheet);
    expect(orders.map((o) => o.value)).toEqual(["8"]);
    expect(orders[0]!.label).toContain("PO-8");
    expect(commitmentChoices(sheet, 8)).toEqual([]);
  });

  it("offers live suppliers, plus a deleted one only where it is already named", () => {
    expect(supplierChoices(sheet)).toEqual([{ value: "5", label: "Acme" }]);
    expect(supplierChoices(sheet, 6).map((s) => s.label)).toEqual([
      "Acme",
      FC.po.deletedSupplier("Old Co"),
    ]);
    expect(sheet.suppliers[0]!.contractEnd).toBe("2027-03-31");
  });

  it("names a supplier row, one hidden from the reader, and the row for none", () => {
    expect(supplierName(sheet, 5)).toBe("Acme");
    expect(supplierName(sheet, 99)).toBe(FC.po.hiddenSupplier);
    expect(supplierName(sheet, null)).toBe(FC.po.noSupplier);
  });
});

function reconSets(
  overrides: {
    project?: Partial<ReconciliationSets["project"]>;
    includesTax?: boolean;
  } = {},
): ReconciliationSets {
  return {
    project: {
      ProjectId: 2,
      CharterFinancingCost: 1000,
      CharterRecurrentCost: null,
      WbsTotalBudget: 1100,
      CurrencyCode: "CAD",
      MixedCurrency: false,
      FinancialCount: 1,
      RowVer: 9,
      ...overrides.project,
    },
    financials: [
      {
        FinancialId: 4,
        Title: "Budget",
        CurrencyCode: "CAD",
        Budget: 1200,
        BudgetIncludesTax: overrides.includesTax ?? true,
        FirstFiscalYear: 2023,
        HorizonYears: 2,
        EscalationRate: 0,
        LinkedLines: 1,
        OutOfSyncLines: 1,
      },
    ],
    lines: [
      {
        FinancialId: 4,
        FinancialLineId: 8,
        Section: "operating",
        FinancialTaxProfileId: 1,
        IsRecurrent: false,
      },
    ],
    amounts: [{ FinancialLineId: 8, FiscalYear: 2023, Amount: 1000 }],
    profiles: [{ FinancialId: 4, FinancialTaxProfileId: 1, Rate: 0.1, Steps: "[]" }],
  };
}

describe("reconciling the charter, the WBS and the financials", () => {
  it("compares the plan on the budget's own basis and flags the drift", () => {
    const r = reconcile(reconSets());
    expect(r).toMatchObject({
      projectId: 2,
      rowVer: 9,
      currency: "CAD",
      charter: "1000.00",
      wbs: "1100.00",
      authorised: "1200.00",
      planned: "1100.00",
      outOfSyncLines: 1,
      hasDrift: true,
    });
    expect(reconcile(reconSets({ includesTax: false })).planned).toBe("1000.00");
    expect(charterEstimateFrom(r, "planned")).toBe("1100.00");
    expect(charterEstimateFrom(r, "authorised")).toBe("1200.00");
    expect(charterEstimateFrom(r, "wbs")).toBe("1100.00");
  });

  it.each([
    [[null, null], false],
    [[100n, null], false],
    [[0n, 0n], false],
    [[100n, 100n], true],
    [[100n, 0n], true],
  ])("compares %s only when there is something to compare", (figures, expected) => {
    expect(comparable(figures)).toBe(expected);
  });

  it("never adds budgets in different currencies", () => {
    const sets = reconSets({ project: { MixedCurrency: true, CurrencyCode: null } });
    sets.financials.push({ ...sets.financials[0]!, FinancialId: 5, CurrencyCode: "USD" });
    const r = reconcile(sets);
    expect(r).toMatchObject({
      currency: null,
      authorised: null,
      planned: null,
      charter: "1000.00",
    });
    expect(r.financials.map((f) => [f.currency, f.authorised])).toEqual([
      ["CAD", "1200.00"],
      ["USD", "1200.00"],
    ]);
    expect(charterEstimateFrom(r, "wbs")).toBeNull();
  });

  it("drifts only past 5 % of the larger of at least two known figures", () => {
    expect(drifts([null, 100n])).toBe(false);
    expect(drifts([100n, 104n])).toBe(false);
    expect(drifts([100n, 110n])).toBe(true);
    expect(drifts([0n, 0n])).toBe(false);
  });

  it("reads nothing for a project the reader cannot open", () => {
    expect(toReconciliationSets([[]])).toBeNull();
  });

  it("takes only a known source for the charter estimate", () => {
    expect(
      setCharterEstimateInput.safeParse({ projectId: 2, source: "typed", rowVer: 1 }).success,
    ).toBe(false);
    expect(setCharterEstimateInput.parse({ projectId: "2", source: "wbs", rowVer: 1 })).toEqual({
      projectId: 2,
      source: "wbs",
      rowVer: 1,
    });
  });
});

describe("live earned value", () => {
  it("parses the snapshot with money as decimal text and indices as numbers", () => {
    const dto = toEvmSnapshotDto([
      [
        {
          ProjectId: 2,
          AsOfDate: new Date("2026-12-10T00:00:00Z"),
          CurrencyCode: "CAD",
          MixedCurrency: false,
          BacSource: "financial",
          PvSource: "baseline",
          ProjectBaselineId: 3,
          CanReadDeliverables: true,
          CanReadTransactions: false,
          LabourIncluded: true,
          BAC: 1000,
          PV: 400,
          EV: 300.5,
          AC: "350.25",
          AcLabour: 50,
          CPI: 0.857,
          SPI: "0.75",
          EAC: 1166.67,
          ETC: 816.42,
          VAC: -166.67,
          TCPI: null,
          PercentComplete: 30.05,
          PlannedHours: 40,
          ActualHours: 12.5,
        },
      ],
      [
        {
          KeyDeliverableId: 3,
          ItemName: " ",
          Budget: null,
          Completion: "50",
          PlannedHours: null,
          ActualHours: 2,
        },
      ],
      [{ WeekStart: "2026-12-07", Hours: 4.5 }],
    ]);
    expect(dto).toMatchObject({
      asOf: "2026-12-10",
      bacSource: "financial",
      pvSource: "baseline",
      baselineId: 3,
      canReadTransactions: false,
      bac: "1000.00",
      ev: "300.50",
      ac: "350.25",
      vac: "-166.67",
      cpi: 0.857,
      spi: 0.75,
      tcpi: null,
      actualHours: 12.5,
      items: [{ id: 3, name: "#3", budget: null, completion: 50, actualHours: 2 }],
      weeks: [{ weekStart: "2026-12-07", hours: 4.5 }],
    });
    expect(toEvmSnapshotDto([])).toBeNull();
  });
});
