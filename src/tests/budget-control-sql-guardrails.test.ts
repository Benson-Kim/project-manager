import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The SQL with its comments taken out, so a rule is checked in code, never in prose. */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/^﻿/, "")
    .replace(/\r\n/g, "\n")
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

const EVM = "db/procs/financial/usp_Financial_GetEvmSnapshot.sql";
const RECONCILIATION = "db/procs/financial/usp_Financial_GetReconciliation.sql";
const HEALTH = "db/procs/project/ufn_Project_HealthMetrics.sql";
const SYNC = "db/procs/financial-line/usp_FinancialLine_SyncFromWbs.sql";
const CHARTER = "db/procs/project/usp_Project_SetCharterEstimate.sql";

/** Budget control (migration 132): earned value, the reconciliation and the health figures. */
describe("budget control SQL guardrails", () => {
  it("earns value on the progress the Gantt shows, for the leaves the reader may see", () => {
    const evm = code(EVM);
    expect(evm).toContain(
      "dbo.ufn_KeyDeliverable_ProgressFor(@ProjectId, @ActorRole, @ActorUserId, 0) AS pr",
    );
    expect(evm).toMatch(
      /JOIN app\.KeyDeliverable AS k ON k\.KeyDeliverableId = pr\.KeyDeliverableId/,
    );
    expect(evm).toMatch(
      /NOT EXISTS \(SELECT 1 FROM app\.KeyDeliverable AS ch\s+WHERE ch\.ParentKeyDeliverableId/,
    );
    expect(evm).toContain("pr.Progress");
    expect(evm).toContain("ufn_Visibility_CanSee");
    expect(evm).toContain("<> N'Cancelled'");
    expect(evm).toContain("kb.IsSummary = 0");
    expect(evm).not.toContain("k.PercentComplete");
    expect(evm).not.toMatch(/WHEN N'In Progress' THEN 50/);
  });

  it("never adds money in two currencies", () => {
    for (const path of [EVM, RECONCILIATION, HEALTH]) {
      expect(code(path), path).toMatch(/COUNT\(DISTINCT (fn\.)?CurrencyCode\)/);
    }
    const evm = code(EVM);
    expect(evm).toMatch(/@Bac DECIMAL\(19, 2\) = CASE WHEN @Mixed = 1 THEN NULL/);
    expect(evm).toMatch(/@Ac DECIMAL\(19, 2\) = CASE WHEN @Mixed = 1/);
    expect(code(RECONCILIATION)).toMatch(
      /CASE WHEN @Currencies > 1 THEN 1 ELSE 0 END AS BIT\) AS MixedCurrency/,
    );
    expect(code(HEALTH)).toMatch(/\) <= 1\s*\)/);
  });

  it("locks what it rewrites and refuses a stale charter", () => {
    const sync = code(SYNC);
    expect(sync).toContain("SET XACT_ABORT ON");
    expect(sync).toMatch(/FROM app\.Financial WITH \(UPDLOCK, HOLDLOCK\)/);
    expect(sync).toContain("audit.AuditLog");
    const charter = code(CHARTER);
    expect(charter).toContain("SET XACT_ABORT ON");
    expect(charter).toMatch(/FROM app\.Project WITH \(UPDLOCK, HOLDLOCK\)/);
    expect(charter).toContain("@CurrentVer <> @RowVer");
    expect(charter).toContain("audit.AuditLog");
  });
});
