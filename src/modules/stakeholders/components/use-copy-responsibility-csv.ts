"use client";

import { useToast } from "@/components/ui/toast";
import { responsibility as responsibilityMessages } from "@/lib/messages/projects";
import { responsibilityCsv, type CsvRow } from "../schemas/responsibility-csv";
import type { ResponsibilityFramework } from "../schemas/responsibility-frameworks";
import type { ResponsibilityGrid } from "../schemas/responsibility-grid";
import type { ResponsibilityMember } from "../schemas/responsibility-matrix";

const t = responsibilityMessages;

export interface CsvSource {
  framework: ResponsibilityFramework;
  corner: string;
  members: readonly Pick<ResponsibilityMember, "stakeholderId" | "name">[];
  rows: readonly CsvRow[];
  grid: Pick<ResponsibilityGrid, "roleAt">;
}

/** Copies the matrix as CSV for a spreadsheet, and says whether it worked. */
export function useCopyResponsibilityCsv() {
  const { toast } = useToast();
  return async function copy({ framework, corner, members, rows, grid }: CsvSource) {
    // The byte-order mark is for files a spreadsheet opens, not for pasted text.
    const csv = responsibilityCsv(framework, corner, members, rows, grid).replace(/^\uFEFF/, "");
    try {
      await navigator.clipboard.writeText(csv);
      toast({ variant: "success", title: t.csvCopied });
    } catch {
      toast({ variant: "error", title: t.csvCopyFailed });
    }
  };
}
