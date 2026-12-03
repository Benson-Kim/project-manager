import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(file, "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ");

interface Pair {
  end: string;
  start: string;
  currentStart: string;
  currentEnd: string;
  message: string;
}

/**
 * The update forms send each date's stored value ("...Was") so a row saved with inverted dates
 * stays editable. A browser can send any value there, so the schema trusts it for the form only:
 * the update proc holds the claim against the row itself, and an inverted pair passes only when
 * both dates are exactly the stored ones.
 */
const PROCS: { file: string; pairs: Pair[] }[] = [
  {
    file: "db/procs/project/usp_Project_Update.sql",
    pairs: [
      {
        end: "EndDate",
        start: "StartDate",
        currentStart: "CurrentStart",
        currentEnd: "CurrentEnd",
        message: "EndDate and EstimatedCompletionDate cannot be before StartDate",
      },
      {
        end: "EstimatedCompletionDate",
        start: "StartDate",
        currentStart: "CurrentStart",
        currentEnd: "CurrentEstimated",
        message: "EndDate and EstimatedCompletionDate cannot be before StartDate",
      },
    ],
  },
  {
    file: "db/procs/key-deliverable/usp_KeyDeliverable_Update.sql",
    pairs: [
      {
        end: "Deadline",
        start: "RequestedDate",
        currentStart: "CurrentRequested",
        currentEnd: "CurrentEnd",
        message: "Deadline cannot be before RequestedDate",
      },
      {
        end: "Deadline",
        start: "StartDate",
        currentStart: "CurrentStart",
        currentEnd: "CurrentEnd",
        message: "Deadline cannot be before StartDate",
      },
    ],
  },
  {
    file: "db/procs/risk-issue/usp_RiskIssue_Update.sql",
    pairs: [
      {
        end: "DueDate",
        start: "DateIdentified",
        currentStart: "CurrentIdentified",
        currentEnd: "CurrentDue",
        message: "DueDate cannot be before DateIdentified",
      },
    ],
  },
  {
    file: "db/procs/supplier/usp_Supplier_Update.sql",
    pairs: [
      {
        end: "ContractEndDate",
        start: "ContractStartDate",
        currentStart: "CurrentContractStart",
        currentEnd: "CurrentContractEnd",
        message: "ContractEndDate cannot be before ContractStartDate",
      },
    ],
  },
  {
    file: "db/procs/daily-activity/usp_DailyActivity_Update.sql",
    pairs: [
      {
        end: "CompleteDate",
        start: "RequestDate",
        currentStart: "CurrentRequestDate",
        currentEnd: "CurrentCompleteDate",
        message: "CompleteDate cannot be before RequestDate",
      },
    ],
  },
];

describe("an inverted date pair passes an update proc only when it is what the row holds", () => {
  for (const { file, pairs } of PROCS) {
    const sql = read(file);
    for (const p of pairs) {
      it(`${file.split("/").pop()}: ${p.end} before ${p.start}`, () => {
        const guard =
          `@${p.end} < @${p.start} AND (@${p.currentStart} IS NULL OR @${p.currentEnd} IS NULL ` +
          `OR CAST(@${p.start} AS DATE) <> CAST(@${p.currentStart} AS DATE) ` +
          `OR CAST(@${p.end} AS DATE) <> CAST(@${p.currentEnd} AS DATE))`;
        expect(sql).toContain(guard);
        expect(sql).toContain(`THROW 50004, N'VALIDATION:${p.message}'`);
      });
    }
  }
});
