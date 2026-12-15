import { messages } from "@/lib/messages";
import { formatMoney, parseMoney } from "../calc/money";
import type { SheetDto } from "../schemas/financial";

const FC = messages.financialControl;

export interface Choice {
  value: string;
  label: string;
}

/** The purchase orders an invoice may draw down: the financial's own, never the row itself. */
export function commitmentChoices(sheet: SheetDto, exceptId: number | null = null): Choice[] {
  return sheet.transactions
    .filter((t) => t.kind === "committed" && t.id !== exceptId)
    .map((t) => ({
      value: String(t.id),
      label: FC.po.orderLabel(
        t.purchaseOrderRef ?? t.reference ?? t.date,
        formatMoney(parseMoney(t.amount) ?? 0n, sheet.financial.currency),
      ),
    }));
}

/**
 * The suppliers a line or transaction may name: the project's live ones, plus the deleted one
 * it already names so an old record keeps showing who it paid.
 */
export function supplierChoices(sheet: SheetDto, currentId: number | null = null): Choice[] {
  return sheet.suppliers
    .filter((s) => !s.isDeleted || s.id === currentId)
    .map((s) => ({
      value: String(s.id),
      label: s.isDeleted ? FC.po.deletedSupplier(s.name) : s.name,
    }));
}

/** A supplier's name for a figure row; null gathers what names none. */
export function supplierName(sheet: SheetDto, supplierId: number | null): string {
  if (supplierId === null) return FC.po.noSupplier;
  return sheet.suppliers.find((s) => s.id === supplierId)?.name ?? FC.po.hiddenSupplier;
}
