import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS = join(process.cwd(), "db", "migrations");

const sql = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--.*$/gm, "");

const statements = (proc: string) =>
  sql(join(process.cwd(), "db", "procs", "person", `${proc}.sql`)).split(";");

function personColumns(): string[] {
  const found = new Set<string>();
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql"))) {
    const text = sql(join(MIGRATIONS, file));
    for (const reference of text.matchAll(/REFERENCES\s+app\.Person\s*\(/g)) {
      const before = text.slice(0, reference.index);
      const table = [...before.matchAll(/(?:ALTER|CREATE)\s+TABLE\s+app\.(\w+)/g)].at(-1)?.[1];
      const column = [...before.matchAll(/\b(\w*PersonId)\s+INT\b/g)].at(-1)?.[1];
      found.add(`${table}.${column}`);
    }
  }
  return [...found].sort();
}

/** `linked` by a typed name; `named` when the row keeps the name beside the link. */
interface Behaviour {
  linked: boolean;
  unlinked: boolean;
  named: boolean;
}

const ONE_OF: Behaviour = { linked: true, unlinked: true, named: false };
const KEEPS_NAME: Behaviour = { linked: true, unlinked: true, named: true };
/** Belongs to the person or is derived from the records, so only a merge moves it. */
const PERSON_OWNED: Behaviour = { linked: false, unlinked: false, named: false };

const COLUMNS: Record<string, Behaviour> = {
  "Assignment.PersonId": PERSON_OWNED,
  "DailyActivity.AssignedToPersonId": ONE_OF,
  "DailyActivity.RequesterPersonId": ONE_OF,
  "GovernanceReport.OwnerPersonId": KEEPS_NAME,
  "GovernanceReportApproval.PersonId": KEEPS_NAME,
  "GovernanceReportDistribution.PersonId": KEEPS_NAME,
  "NonWorkingDay.PersonId": PERSON_OWNED,
  "Note.OwnerPersonId": KEEPS_NAME,
  "ProductDescription.ApproverPersonId": ONE_OF,
  "FollowOnAction.OwnerPersonId": KEEPS_NAME,
  "Lesson.ActionOwnerPersonId": KEEPS_NAME,
  "Lesson.LoggedByPersonId": KEEPS_NAME,
  "MeetingActionItem.AssigneePersonId": KEEPS_NAME,
  "MeetingParticipant.GuestPersonId": KEEPS_NAME,
  "ParkingLotItem.OwnerPersonId": KEEPS_NAME,
  "ProductDescription.OwnerPersonId": ONE_OF,
  "Project.BusinessAnalystPersonId": ONE_OF,
  "Project.ProjectManagerPersonId": ONE_OF,
  "Project.ProjectSponsorPersonId": ONE_OF,
  "ProjectAssignee.PersonId": KEEPS_NAME,
  "QuestionAnswer.AssignedToPersonId": ONE_OF,
  "RiskIssue.ApprovedByPersonId": KEEPS_NAME,
  "RiskIssue.OwnerPersonId": ONE_OF,
  "RiskIssue.RaisedByPersonId": KEEPS_NAME,
  "RiskIssue.ReportAuthorPersonId": KEEPS_NAME,
  // A stakeholder's name is split in two, so it is neither matched nor rewritten by full name.
  "Stakeholder.PersonId": { linked: false, unlinked: true, named: false },
  "Supplier.ContactPersonId": KEEPS_NAME,
  "TodoItem.AssigneePersonId": KEEPS_NAME,
};

describe("who may approve a report", () => {
  it("is decided by the approving account alone, never by the person a name is linked to", () => {
    const procs = join(process.cwd(), "db", "procs", "governance-report");
    const access = sql(join(procs, "usp_GovernanceReport_ListPortfolio.sql"));
    expect(access).toContain("a.ApproverUserId = @ActorUserId");
    for (const file of ["ListPortfolio", "Finalize"])
      expect(sql(join(procs, `usp_GovernanceReport_${file}.sql`))).not.toMatch(
        /\b[a-z]\.PersonId\b/,
      );
  });
});

describe("every column that links a person", () => {
  it("is listed here", () => {
    expect(personColumns()).toEqual(Object.keys(COLUMNS).sort());
  });

  describe.each(Object.entries(COLUMNS))("%s", (key, behaviour) => {
    const [table, column] = key.split(".");
    const touches = (proc: string, pattern: string) =>
      statements(proc).some(
        (statement) =>
          new RegExp(`app\\.${table}\\b`).test(statement) && new RegExp(pattern).test(statement),
      );

    it("follows a merge", () => {
      expect(touches("usp_Person_Merge", `SET\\s+${column}\\s*=\\s*@TargetPersonId`)).toBe(true);
    });
    it.runIf(behaviour.linked)("is linked from a typed name", () => {
      expect(touches("usp_Person_LinkNames", `\\b${column}\\s*=\\s*w\\.PersonId`)).toBe(true);
    });
    it.runIf(behaviour.unlinked)("is cleared when the person is removed", () => {
      expect(touches("usp_Person_Unlink", `\\b${column}\\s*=\\s*NULL`)).toBe(true);
    });
    it.runIf(behaviour.named)("has its stored name rewritten on a rename", () => {
      expect(touches("usp_Person_SyncNames", `\\b${column}\\s*=\\s*@PersonId`)).toBe(true);
    });
  });
});
