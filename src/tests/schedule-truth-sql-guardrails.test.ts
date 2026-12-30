import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASELINE_NAME_MAX } from "@/modules/key-deliverables/schemas/baseline";
import { MAX_GANTT_HOLIDAYS } from "@/modules/key-deliverables/schemas/key-deliverable";
import {
  CANCELLED_STATUS,
  DEFAULT_ROLLUP_MODE,
  PROGRESS_ROLLUP_MODES,
  statusToCompletion,
} from "@/modules/key-deliverables/schemas/wbs";
import {
  DEFAULT_WORKWEEK_MASK,
  HOLIDAY_SLACK_DAYS,
  MODE_WORKWEEK_MASK,
  WORKING_DAYS_MODES,
  WORKWEEK_MASK_MAX,
  WORKWEEK_MASK_MIN,
} from "@/modules/key-deliverables/schemas/work-calendar";

function sql(path: string): string {
  return readFileSync(path, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");
}

/** The SQL with its comments taken out, so a rule is checked in code, never in prose. */
function code(path: string): string {
  return sql(path)
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

const MIGRATION = "db/migrations/131_pmo_schedule_calendar_baselines.sql";
const KD = "db/procs/key-deliverable";
const CALENDAR = "db/procs/non-working-day";
const BASELINE = "db/procs/project-baseline";
const PROJECT = "db/procs/project";
const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

/** Schedule truth (migration 131): the rules the Gantt applies are the ones the database applies. */
describe("schedule truth SQL guardrails", () => {
  it("allows the same modes, masks and percent range in the database as in the app", () => {
    const migration = code(MIGRATION);
    expect(migration).toContain(`CHECK (ProgressRollupMode IN (${quoted(PROGRESS_ROLLUP_MODES)}))`);
    expect(migration).toContain(`DEFAULT '${DEFAULT_ROLLUP_MODE}'`);
    expect(migration).toContain(`CHECK (WorkingDaysMode IN (${quoted(WORKING_DAYS_MODES)}))`);
    expect(migration).toContain(`DEFAULT ${DEFAULT_WORKWEEK_MASK};`);
    expect(migration).toContain(
      `CHECK (WorkweekMask BETWEEN ${WORKWEEK_MASK_MIN} AND ${WORKWEEK_MASK_MAX})`,
    );
    expect(migration).toContain(
      "CHECK (PercentComplete IS NULL OR PercentComplete BETWEEN 0 AND 100)",
    );
    expect(migration).toContain("CHECK (PlannedHours IS NULL OR PlannedHours >= 0)");
    expect(migration).toMatch(
      new RegExp(`\\bName\\s+NVARCHAR\\(${BASELINE_NAME_MAX}\\)\\s+NOT NULL`),
    );
  });

  it("is safe to run twice", () => {
    const migration = code(MIGRATION);
    for (const column of ["PercentComplete", "PlannedHours"]) {
      expect(migration).toContain(`COL_LENGTH(N'app.KeyDeliverable', N'${column}') IS NULL`);
    }
    for (const column of ["ProgressRollupMode", "WorkingDaysMode", "WorkweekMask"]) {
      expect(migration).toContain(`COL_LENGTH(N'app.Project', N'${column}') IS NULL`);
    }
    expect(migration).toContain("OBJECT_ID(N'app.ProjectBaseline', N'U') IS NULL");
    expect(migration).toContain("OBJECT_ID(N'app.KeyDeliverableBaseline', N'U') IS NULL");
  });

  it("stores the workweek each preset names, as the app reads it", () => {
    for (const proc of ["usp_Project_Create", "usp_Project_Update"]) {
      const body = code(`${PROJECT}/${proc}.sql`);
      expect(body).toContain(`WHEN 'SunThu' THEN ${MODE_WORKWEEK_MASK.SunThu}`);
      expect(body).toContain(`VALIDATION:WorkingDaysMode must be Calendar, MonFri or SunThu`);
      expect(body).toContain(`ProgressRollupMode NOT IN (${quoted(PROGRESS_ROLLUP_MODES)})`);
    }
    expect(code(`${PROJECT}/usp_Project_Update.sql`)).toContain(
      `WHEN 'MonFri' THEN ${MODE_WORKWEEK_MASK.MonFri}`,
    );
  });

  it("counts working days the same way in both calendar functions and in the app", () => {
    for (const fn of ["ufn_WorkCalendar_AddDays", "ufn_WorkCalendar_DiffDays"]) {
      const body = code(`${CALENDAR}/${fn}.sql`);
      expect(body).toContain("DATEDIFF(DAY, '19000107',");
      expect(body).not.toMatch(/DATEPART\s*\(\s*(WEEKDAY|DW)\b/i);
      expect(body).not.toMatch(/DATENAME\s*\(/i);
      expect(body).toContain("WHERE DayKind = N'holiday' AND IsDeleted = 0");
    }
    expect(code(`${CALENDAR}/ufn_WorkCalendar_AddDays.sql`)).toContain(
      `DECLARE @HolidaySlack INT = ${HOLIDAY_SLACK_DAYS};`,
    );
  });

  it("reads progress from a status as the app does, leaving the cancelled out", () => {
    const body = code(`${KD}/ufn_KeyDeliverable_ProgressFor.sql`);
    expect(body).toContain(`WHEN N'Completed' THEN ${statusToCompletion("Completed")}e0`);
    expect(body).toContain(`WHEN N'In Progress' THEN ${statusToCompletion("In Progress")}e0`);
    expect(body).toContain(`WHEN N'On Hold' THEN ${statusToCompletion("On Hold")}e0`);
    expect(body).toContain(`WHEN N'Blocked' THEN ${statusToCompletion("Blocked")}e0`);
    expect(body).toContain(`kd.[Status] = N'${CANCELLED_STATUS}'`);
    for (const mode of PROGRESS_ROLLUP_MODES.filter((m) => m !== DEFAULT_ROLLUP_MODE)) {
      expect(body).toMatch(new RegExp(`WHEN '${mode}'\\s+THEN`));
    }
  });

  it("has one progress rule, read for the project's health as the reader sees the plan", () => {
    expect(code(`${KD}/ufn_KeyDeliverable_Progress.sql`)).toContain(
      "FROM dbo.ufn_KeyDeliverable_ProgressFor(@ProjectId, N'Admin', NULL, 0)",
    );
    const health = code(`${PROJECT}/ufn_Project_HealthMetrics.sql`);
    expect(health).toContain(
      "dbo.ufn_KeyDeliverable_ProgressFor(planned.ProjectId, @ActorRole, @ActorUserId, @SharedOnly)",
    );
    expect(health).toContain("k.ProjectId = @ProjectId AND k.IsDeleted = 0) AS planned");
    expect(health).not.toMatch(/WHEN N'In Progress'\s+THEN 50/);
    const rule = code(`${KD}/ufn_KeyDeliverable_ProgressFor.sql`);
    expect(rule).toContain("dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId,");
    expect(rule).toContain("@SharedOnly = 0 OR k.VisibilityScope <> 'Internal'");
    expect(rule).toContain("N'requirements') AS cr");
    expect(rule).toMatch(
      /SET Stated = NULL\s+FROM @Item AS i\s+JOIN app\.KeyDeliverable AS ch ON ch\.ParentKeyDeliverableId = i\.KeyDeliverableId AND ch\.IsDeleted = 0;/,
    );
    expect(code(`${KD}/usp_KeyDeliverable_GanttData.sql`)).toMatch(
      /CASE WHEN NOT EXISTS \(SELECT 1 FROM app\.KeyDeliverable AS ch\s+WHERE ch\.ParentKeyDeliverableId = kd\.KeyDeliverableId AND ch\.IsDeleted = 0\)\s+THEN kd\.PercentComplete END/,
    );
  });

  it("rolls progress up wherever an input to it changes", () => {
    for (const proc of ["usp_KeyDeliverable_SetStatus", "usp_KeyDeliverable_Update"]) {
      expect(code(`${KD}/${proc}.sql`)).toContain("EXEC internal.usp_KeyDeliverable_RollUp");
    }
    const rollUp = code(`${KD}/usp_KeyDeliverable_RollUp.sql`);
    expect(rollUp).toContain("dbo.ufn_KeyDeliverable_Progress(@ProjectId)");
    expect(rollUp).toContain("CAST(ROUND(p.Progress, 2) AS DECIMAL(5, 2))");
    expect(code(`${PROJECT}/usp_Project_Update.sql`)).toContain(
      "EXEC internal.usp_KeyDeliverable_RollUp",
    );
    for (const proc of [
      "usp_Requirement_Create",
      "usp_Requirement_Update",
      "usp_Requirement_SetPlanning",
      "usp_Requirement_Allocate",
      "usp_Requirement_Unallocate",
      "usp_RequirementLink_Create",
      "usp_RequirementLink_Update",
    ]) {
      const body = code(`db/procs/requirement/${proc}.sql`);
      const rollUp = body.indexOf("EXEC internal.usp_KeyDeliverable_RollUp");
      expect(rollUp, proc).toBeGreaterThan(body.indexOf("BEGIN TRAN;"));
      expect(rollUp, proc).toBeLessThan(body.indexOf("COMMIT;"));
    }
  });

  it("keeps the milestone flag and a parent's own progress out of the plain update", () => {
    const update = code(`${KD}/usp_KeyDeliverable_Update.sql`);
    const params = update.slice(0, update.indexOf("\nAS\n"));
    expect(params).not.toContain("@IsMilestone");
    expect(params).toMatch(/@PercentCompleteSet\s+BIT\s+= 0/);
    expect(params).toMatch(/@PlannedHoursSet\s+BIT\s+= 0/);
  });

  it("advances links and reschedules in working days", () => {
    for (const proc of [
      "usp_KeyDeliverable_CascadeDependencies",
      "usp_KeyDeliverable_Reschedule",
    ]) {
      const body = code(`${KD}/${proc}.sql`);
      expect(body).toContain("dbo.ufn_WorkCalendar_AddDays(");
      expect(body).toContain("dbo.ufn_WorkCalendar_DiffDays(");
    }
  });

  it("sends no more holidays to the Gantt than the app reads", () => {
    expect(code(`${KD}/usp_KeyDeliverable_GanttData.sql`)).toContain(
      `TOP (${MAX_GANTT_HOLIDAYS}) [Date]`,
    );
  });

  it("captures and deletes baselines under the project lock, audited, and checks the version", () => {
    for (const proc of ["usp_ProjectBaseline_Capture", "usp_ProjectBaseline_Delete"]) {
      const body = code(`${BASELINE}/${proc}.sql`);
      expect(body).toContain("SET XACT_ABORT ON;");
      expect(body).toContain("BEGIN TRAN;");
      expect(body).toContain("FROM app.Project WITH (UPDLOCK, HOLDLOCK)");
      expect(body).toMatch(/INSERT INTO audit\.AuditLog \([^)]*ProjectId, EntityDisplayName/);
    }
    const remove = code(`${BASELINE}/usp_ProjectBaseline_Delete.sql`);
    expect(remove).toContain("AND CAST(RowVer AS BIGINT) = @RowVer");
    expect(remove).toContain("THROW 50002, N'CONFLICT:");
  });

  it("filters what each reader gets back from a baseline", () => {
    expect(code(`${BASELINE}/usp_ProjectBaseline_GetById.sql`)).toContain(
      "dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope)",
    );
    for (const proc of ["usp_ProjectBaseline_List", "usp_ProjectBaseline_Capture"]) {
      expect(code(`${BASELINE}/${proc}.sql`)).toContain(
        "dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials')",
      );
    }
  });
});
