-- usp_QualityRecord_Update — update one app.QualityRecord with rowversion concurrency.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- The approval fields are deliberately not written here: an approval is recorded by
--   dbo.usp_QualityRecord_Approve, so an edit of the plan can never sign a product off.
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_Update
    @QualityRecordId       INT,
    @RowVer                BIGINT,
    @KeyDeliverableId      INT,
    @QualityMethod         NVARCHAR(150),
    @StageId               INT           = NULL,
    @QualityCriteria       NVARCHAR(MAX) = NULL,
    @PlannedDate           DATE          = NULL,
    @CompletedDate         DATE          = NULL,
    @ReviewerStakeholderId INT           = NULL,
    @Result                NVARCHAR(30)  = N'Planned',
    @OffSpecIssueId        INT           = NULL,
    @EvidenceAttachmentId  INT           = NULL,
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

    IF NULLIF(TRIM(@QualityMethod), N'') IS NULL
        THROW 50004, N'VALIDATION:A quality check needs a method', 1;

    SET @Result = ISNULL(NULLIF(TRIM(@Result), N''), N'Planned');
    IF @Result NOT IN (N'Planned', N'In Review', N'Passed', N'Conditional', N'Off-Spec')
        THROW 50004, N'VALIDATION:That is not a quality result', 1;

    IF @PlannedDate IS NOT NULL AND @CompletedDate IS NOT NULL AND @CompletedDate < @PlannedDate
        THROW 50004, N'VALIDATION:The check was completed before it was planned', 1;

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

    IF NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                   WHERE KeyDeliverableId = @KeyDeliverableId
                     AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That product was not found in this project', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @ReviewerStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @ReviewerStakeholderId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That reviewer was not found in this project', 1;

    IF @OffSpecIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @OffSpecIssueId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That issue was not found in this project', 1;

    IF @EvidenceAttachmentId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.FileAttachment
                       WHERE FileAttachmentId = @EvidenceAttachmentId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That file was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT QualityRecordId, [ProjectId], KeyDeliverableId, StageId, QualityMethod,
                PlannedDate, CompletedDate, [Result], OffSpecIssueId
         FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.QualityRecord SET
        KeyDeliverableId      = @KeyDeliverableId,
        StageId               = @StageId,
        QualityMethod         = TRIM(@QualityMethod),
        QualityCriteria       = @QualityCriteria,
        PlannedDate           = @PlannedDate,
        CompletedDate         = @CompletedDate,
        ReviewerStakeholderId = @ReviewerStakeholderId,
        [Result]              = @Result,
        OffSpecIssueId        = @OffSpecIssueId,
        EvidenceAttachmentId  = @EvidenceAttachmentId,
        UpdatedAtUtc          = SYSUTCDATETIME(),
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
            (SELECT QualityRecordId, [ProjectId], KeyDeliverableId, StageId, QualityMethod,
                    PlannedDate, CompletedDate, [Result], OffSpecIssueId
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
