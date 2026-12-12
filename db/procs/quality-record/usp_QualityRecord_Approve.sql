-- usp_QualityRecord_Approve — record (or withdraw) the approval of a product's quality check.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Approval is its own proc so an ordinary edit of the check cannot sign a product off. Clearing
--   @ApproverStakeholderId withdraws the approval and clears its date and notes with it, so the
--   register never shows an approval date with nobody behind it.
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_Approve
    @QualityRecordId       INT,
    @RowVer                BIGINT,
    @ApproverStakeholderId INT           = NULL,
    @ApprovalDate          DATE          = NULL,
    @ApprovalNotes         NVARCHAR(MAX) = NULL,
    @Result                NVARCHAR(30)  = NULL,
    @ActorUserId           INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Quality record not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF @Result IS NOT NULL
       AND @Result NOT IN (N'Planned', N'In Review', N'Passed', N'Conditional', N'Off-Spec')
        THROW 50004, N'VALIDATION:That is not a quality result', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    END

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.QualityRecord
         WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Quality record not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:Quality record was modified by someone else', 1;
    END

    IF @ApproverStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @ApproverStakeholderId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That approver was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT QualityRecordId, [ProjectId], ApproverStakeholderId, ApprovalDate, [Result]
         FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.QualityRecord SET
        ApproverStakeholderId = @ApproverStakeholderId,
        ApprovalDate          = CASE WHEN @ApproverStakeholderId IS NULL THEN NULL
                                     ELSE ISNULL(@ApprovalDate, CAST(@Now AS DATE)) END,
        ApprovalNotes         = CASE WHEN @ApproverStakeholderId IS NULL THEN NULL
                                     ELSE @ApprovalNotes END,
        [Result]              = ISNULL(@Result, [Result]),
        UpdatedAtUtc          = @Now,
        UpdatedBy             = @ActorUserId
    WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.QualityRecord
                       WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Quality record not found', 1;
        THROW 50002, N'CONFLICT:Quality record was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.QualityRecord',
            CAST(@QualityRecordId AS NVARCHAR(64)), @Before,
            (SELECT QualityRecordId, [ProjectId], ApproverStakeholderId, ApprovalDate, [Result]
             FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT q.QualityRecordId,
           q.[ProjectId],
           q.KeyDeliverableId,
           k.[KeyRequirement] AS ProductName,
           q.StageId,
           s.[Name] AS StageName,
           q.QualityMethod,
           q.QualityCriteria,
           q.PlannedDate,
           q.CompletedDate,
           q.ReviewerStakeholderId,
           LTRIM(RTRIM(ISNULL(rv.FirstName, N'') + N' ' + ISNULL(rv.LastName, N''))) AS ReviewerName,
           q.ApproverStakeholderId,
           LTRIM(RTRIM(ISNULL(ap.FirstName, N'') + N' ' + ISNULL(ap.LastName, N''))) AS ApproverName,
           q.[Result],
           q.ApprovalDate,
           q.ApprovalNotes,
           q.OffSpecIssueId,
           q.EvidenceAttachmentId,
           q.CreatedAtUtc,
           q.UpdatedAtUtc,
           CAST(q.RowVer AS BIGINT) AS RowVer
    FROM app.QualityRecord AS q
    JOIN app.KeyDeliverable k ON k.KeyDeliverableId = q.KeyDeliverableId
    LEFT JOIN app.ProjectStage s ON s.StageId = q.StageId AND s.IsDeleted = 0
    LEFT JOIN app.Stakeholder rv ON rv.StakeholderId = q.ReviewerStakeholderId AND rv.IsDeleted = 0
    LEFT JOIN app.Stakeholder ap ON ap.StakeholderId = q.ApproverStakeholderId AND ap.IsDeleted = 0
    WHERE q.QualityRecordId = @QualityRecordId;
END;
GO
