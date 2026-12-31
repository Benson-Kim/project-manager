import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PROCS = "db/procs";
const sql = (proc: string) => readFileSync(`${PROCS}/${proc}.sql`, "utf8");

const QUOTA_LOCK =
  /EXEC @Lock = sp_getapplock @Resource = @Bucket, @LockMode = 'Exclusive',\s+@LockOwner = 'Transaction'/;

const CREATOR_QUOTA_LOCK =
  /EXEC @Lock = sp_getapplock @Resource = @CreatorBucket, @LockMode = 'Exclusive',\s+@LockOwner = 'Transaction',\s+@LockTimeout = 15000/;

/**
 * The attachment quota (ADR-0026 §6) is a sum over a project's live files, so
 * every write that adds bytes to a project takes that project's quota lock
 * inside its transaction and refuses with QUOTA_EXCEEDED: adding a file, and
 * moving an activity whose files go with it.
 */
describe("attachment quota SQL guardrails", () => {
  it.each([
    "daily-activity/usp_DailyActivity_AddFile",
    "note/usp_Note_AddFile",
    "financial-document/usp_FinancialDocument_AddFile",
    "recycle-bin/usp_RecycleBin_Restore",
    "project/usp_Project_AddFile",
    "key-deliverable/usp_KeyDeliverable_AddFile",
    "requirement/usp_Requirement_AddFile",
    "supplier/usp_Supplier_AddFile",
    "meeting/usp_Meeting_AddFile",
    "decision/usp_Decision_AddFile",
    "risk-issue/usp_RiskIssue_AddFile",
    "board-card/usp_BoardCard_AddFile",
    "whiteboard/usp_Whiteboard_AddFile",
    "board/usp_Board_SetProject",
  ])("%s takes the destination's quota lock inside its transaction", (proc) => {
    const text = sql(proc);
    expect(text).toContain("THEN N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12))");
    expect(text).toContain("ELSE N'file-quota:user:' + CAST(@ActorUserId AS NVARCHAR(12))");
    expect(text).toMatch(QUOTA_LOCK);
    expect(text.search(QUOTA_LOCK)).toBeGreaterThan(text.indexOf("BEGIN TRAN"));
    expect(text).toMatch(/THROW 50006, N'QUOTA_EXCEEDED:/);
  });

  it("isolates project-less upload quota usage by CreatedBy = @ActorUserId", () => {
    for (const proc of [
      "daily-activity/usp_DailyActivity_AddFile",
      "daily-activity/usp_DailyActivity_CanAddFile",
      "note/usp_Note_AddFile",
      "note/usp_Note_CanAddFile",
      "project/usp_Project_AddFile",
      "project/usp_Project_CanAddFile",
      "key-deliverable/usp_KeyDeliverable_AddFile",
      "key-deliverable/usp_KeyDeliverable_CanAddFile",
      "requirement/usp_Requirement_AddFile",
      "requirement/usp_Requirement_CanAddFile",
      "supplier/usp_Supplier_AddFile",
      "supplier/usp_Supplier_CanAddFile",
      "meeting/usp_Meeting_AddFile",
      "meeting/usp_Meeting_CanAddFile",
      "decision/usp_Decision_AddFile",
      "decision/usp_Decision_CanAddFile",
      "risk-issue/usp_RiskIssue_AddFile",
      "risk-issue/usp_RiskIssue_CanAddFile",
      "board-card/usp_BoardCard_AddFile",
      "board-card/usp_BoardCard_CanAddFile",
      "whiteboard/usp_Whiteboard_AddFile",
      "whiteboard/usp_Whiteboard_CanAddFile",
      "board/usp_Board_SetProject",
    ]) {
      expect(sql(proc), proc).toContain(
        "@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @ActorUserId",
      );
    }
  });

  it.each([
    "daily-activity/usp_DailyActivity_SetProject",
    "daily-activity/usp_DailyActivity_Update",
  ])(
    "%s locks project destination or per-creator project-less buckets in ascending CreatedBy order",
    (proc) => {
      const text = sql(proc);
      const beginTran = text.indexOf("BEGIN TRAN");
      const updateFiles = text.indexOf("UPDATE f SET ProjectId = @ProjectId");
      expect(beginTran).toBeGreaterThan(-1);
      expect(updateFiles).toBeGreaterThan(beginTran);

      // Destination is a project: lock file-quota:<ProjectId> and sum live project files.
      expect(text).toContain("N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12))");
      expect(text).toMatch(QUOTA_LOCK);
      expect(text.search(QUOTA_LOCK)).toBeGreaterThan(beginTran);
      expect(text.search(QUOTA_LOCK)).toBeLessThan(updateFiles);
      expect(text).toContain("WHERE IsDeleted = 0 AND ProjectId = @ProjectId");

      // Destination is ProjectId = NULL: group by CreatedBy and lock/check each creator ASC, never @ActorUserId.
      expect(text).not.toContain("file-quota:user:' + CAST(@ActorUserId");
      expect(text).not.toContain("CreatedBy = @ActorUserId");
      expect(text).toMatch(
        /INSERT INTO @CreatorMoves \(CreatedBy, MoveBytes\)\s+SELECT f\.CreatedBy, SUM\(f\.SizeBytes\)[\s\S]*?WHERE l\.DailyActivityId = @DailyActivityId AND f\.IsDeleted = 0[\s\S]*?AND f\.SizeBytes > 0\s+AND f\.ProjectId IS NOT NULL\s+GROUP BY f\.CreatedBy\s+ORDER BY f\.CreatedBy ASC;/,
      );
      expect(text).toMatch(/ORDER BY CreatedBy ASC;/);
      expect(text).toContain("N'file-quota:user:' + CAST(@CreatorId AS NVARCHAR(12))");
      expect(text).toMatch(CREATOR_QUOTA_LOCK);
      expect(text.search(CREATOR_QUOTA_LOCK)).toBeGreaterThan(beginTran);
      expect(text.search(CREATOR_QUOTA_LOCK)).toBeLessThan(updateFiles);
      expect(text).toMatch(
        /ISNULL\(\(SELECT SUM\(SizeBytes\) FROM app\.FileAttachment\s+WHERE IsDeleted = 0 AND ProjectId IS NULL AND CreatedBy = @CreatorId\), 0\)/,
      );
      expect(text).toMatch(
        /IF @CreatorUsed \+ @CreatorMovingBytes > @QuotaBytes\s+THROW 50006, N'QUOTA_EXCEEDED:/,
      );
      expect(text.indexOf("THROW 50006")).toBeGreaterThan(beginTran);
      expect(text.lastIndexOf("THROW 50006")).toBeLessThan(updateFiles);
    },
  );

  it("requires Manager + daily-activities:delete only when leaving a project (@RowProjectId IS NOT NULL)", () => {
    for (const proc of [
      "daily-activity/usp_DailyActivity_Update",
      "daily-activity/usp_DailyActivity_SetProject",
    ]) {
      const text = sql(proc);
      expect(text, proc).toMatch(
        /IF @RowProjectId IS NOT NULL[\s\S]*@MinLevel = N'Manager',\s*@Permission = N'daily-activities:delete'/,
      );
    }
  });

  it("a move checks the quota before its attachments change project", () => {
    const text = sql("daily-activity/usp_DailyActivity_Update");
    expect(text).toContain("@QuotaBytes BIGINT = NULL");
    expect(text.indexOf("DECLARE @Unshown")).toBeLessThan(text.indexOf("THROW 50006"));
    expect(text.lastIndexOf("THROW 50006")).toBeLessThan(
      text.indexOf("UPDATE f SET ProjectId = @ProjectId"),
    );
  });

  it.each([
    "daily-activity/usp_DailyActivity_AddFile",
    "daily-activity/usp_DailyActivity_SetProject",
    "daily-activity/usp_DailyActivity_Update",
    "note/usp_Note_AddFile",
    "financial-document/usp_FinancialDocument_AddFile",
    "recycle-bin/usp_RecycleBin_Restore",
    "project/usp_Project_AddFile",
    "key-deliverable/usp_KeyDeliverable_AddFile",
    "requirement/usp_Requirement_AddFile",
    "supplier/usp_Supplier_AddFile",
    "meeting/usp_Meeting_AddFile",
    "decision/usp_Decision_AddFile",
    "risk-issue/usp_RiskIssue_AddFile",
    "board-card/usp_BoardCard_AddFile",
    "whiteboard/usp_Whiteboard_AddFile",
    "board/usp_Board_SetProject",
  ])("%s refuses NULL or non-positive @QuotaBytes when adding or moving file bytes", (proc) => {
    expect(sql(proc)).toMatch(/IF @QuotaBytes IS NULL OR @QuotaBytes <= 0\s+THROW 50004/);
  });

  it("denies access to soft-deleted projects before checking Admin role while preserving Admin Manager on project-less records", () => {
    const resolve = sql("access-level/ufn_AccessLevel_Resolve");
    const projectCheck = resolve.indexOf(
      "app.Project p WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0",
    );
    const adminCheck = resolve.indexOf("WHEN @ActorRole = N'Admin'");
    expect(projectCheck).toBeGreaterThan(-1);
    expect(adminCheck).toBeGreaterThan(projectCheck);
    expect(resolve).toContain(
      "CASE WHEN @ProjectId IS NOT NULL OR @AllowProjectless = 1 THEN N'Manager' END",
    );
  });

  it("usp_Project_Delete cascades parents before app.FileAttachment to preserve lock order", () => {
    const del = sql("project/usp_Project_Delete");
    const noteUpdate = del.indexOf("UPDATE app.Note SET");
    const financialUpdate = del.indexOf("UPDATE app.Financial SET");
    const activityUpdate = del.indexOf("UPDATE app.DailyActivity SET");
    const fileUpdate = del.indexOf("OUTPUT inserted.FileAttachmentId INTO @RemovedFiles");
    expect(noteUpdate).toBeGreaterThan(-1);
    expect(financialUpdate).toBeGreaterThan(-1);
    expect(activityUpdate).toBeGreaterThan(-1);
    expect(fileUpdate).toBeGreaterThan(noteUpdate);
    expect(fileUpdate).toBeGreaterThan(financialUpdate);
    expect(fileUpdate).toBeGreaterThan(activityUpdate);
  });

  it("usp_Project_Delete locks the project's whiteboards before it marks the project", () => {
    const del = sql("project/usp_Project_Delete");
    const boardLock = del.indexOf("FROM app.Whiteboard WITH (UPDLOCK)");
    expect(boardLock).toBeGreaterThan(-1);
    expect(boardLock).toBeLessThan(del.indexOf("UPDATE app.Project SET"));
  });

  it.each([
    "project/usp_Project_Delete",
    "financial/usp_Financial_Delete",
    "financial-document/usp_FinancialDocument_Delete",
  ])("%s audits every cascaded app.FileAttachment soft-delete", (proc) => {
    const text = sql(proc);
    expect(text).toMatch(/OUTPUT inserted\.FileAttachmentId\b[^;]*INTO @RemovedFiles/);
    expect(text).toMatch(
      /SELECT @ActorUserId, N'Delete', N'app\.FileAttachment'[\s\S]*?FROM @RemovedFiles/,
    );
  });
});

/**
 * Pictures pasted into a daily activity's comments are attachments the list
 * leaves out; a save that drops a picture from the comments frees its quota.
 */
describe("pictures pasted into daily-activity comments", () => {
  const update = sql("daily-activity/usp_DailyActivity_Update");
  const reconcile = update.slice(update.indexOf("DECLARE @Unshown"));

  it("only an uploaded file can be marked as pasted", () => {
    expect(sql("daily-activity/usp_DailyActivity_AddFile")).toMatch(
      /IF ISNULL\(@IsInline, 0\) = 1 AND @IsFile = 0\s+THROW 50004/,
    );
  });

  it("are left out of the attachment list but still served", () => {
    expect(sql("daily-activity/usp_DailyActivity_ListFiles")).toMatch(
      /WHERE l\.DailyActivityId = @DailyActivityId AND l\.IsInline = 0 AND f\.IsDeleted = 0/,
    );
    expect(sql("daily-activity/usp_DailyActivity_GetFile")).not.toMatch(/IsInline/);
  });

  it("are removed in the save's transaction once the comments no longer link them", () => {
    expect(update.indexOf("DECLARE @Unshown")).toBeGreaterThan(update.indexOf("BEGIN TRAN"));
    expect(update.indexOf("FROM @Unshown r")).toBeLessThan(update.lastIndexOf("COMMIT"));
    expect(reconcile).toMatch(
      /OUTPUT inserted\.FileAttachmentId INTO @Unshown\s+FROM app\.FileAttachment f\s+JOIN app\.DailyActivityFile l ON l\.FileAttachmentId = f\.FileAttachmentId\s+WHERE l\.DailyActivityId = @DailyActivityId AND l\.IsInline = 1 AND f\.IsDeleted = 0\s+AND CHARINDEX\(N'\/api\/files\/' \+ CAST\(f\.FileAttachmentId AS NVARCHAR\(12\)\) \+ N'\?owner=daily-activity',\s+ISNULL\(@Comments, N''\)\) = 0;/,
    );
    expect(reconcile).toMatch(
      /SELECT @ActorUserId, N'Delete', N'app\.FileAttachment'[\s\S]*?FROM @Unshown r;/,
    );
  });

  it("never removes an uploaded attachment on save", () => {
    expect(update.match(/IsDeleted\s+= 1/g)).toHaveLength(1);
    expect(reconcile).toMatch(/l\.IsInline = 1/);
  });

  it("matches the link the editor writes for a pasted picture", () => {
    expect(readFileSync("src/components/ui/rich-text/editor-surface.tsx", "utf8")).toContain(
      "`/api/files/${outcome.id}?owner=${target.owner}`",
    );
  });
});
