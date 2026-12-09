-- usp_QualityRecord_Create — insert one app.QualityRecord and return the new row.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003),
--   because a quality check is what the board approves a product against.
-- Every id the caller supplies is checked against @ProjectId under the project lock, so a record
--   can never quote a product, stage, stakeholder or issue from another project.
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_Create
    @ProjectId             INT,
    @KeyDeliverableId      INT,
    @QualityMethod         NVARCHAR(150),
    @StageId               INT           = NULL,
    @QualityCriteria       NVARCHAR(MAX) = NULL,
    @PlannedDate           DATE          = NULL,
    @CompletedDate         DATE          = NULL,
    @ReviewerStakeholderId INT           = NULL,
    @ApproverStakeholderId INT           = NULL,
    @Result                NVARCHAR(30)  = N'Planned',
    @ApprovalDate          DATE          = NULL,
    @ApprovalNotes         NVARCHAR(MAX) = NULL,
    @OffSpecIssueId        INT           = NULL,
    @EvidenceAttachmentId  INT           = NULL,
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid             UNIQUEIDENTIFIER = NULL,
    @ActorUserId           INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

    IF NULLIF(TRIM(@QualityMethod), N'') IS NULL
        THROW 50004, N'VALIDATION:A quality check needs a method', 1;

    SET @Result = ISNULL(NULLIF(TRIM(@Result), N''), N'Planned');
    IF @Result NOT IN (N'Planned', N'In Review', N'Passed', N'Conditional', N'Off-Spec')
        THROW 50004, N'VALIDATION:That is not a quality result', 1;

    IF @PlannedDate IS NOT NULL AND @CompletedDate IS NOT NULL AND @CompletedDate < @PlannedDate
        THROW 50004, N'VALIDATION:The check was completed before it was planned', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                   WHERE KeyDeliverableId = @KeyDeliverableId
                     AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That product was not found in this project', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @ReviewerStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @ReviewerStakeholderId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That reviewer was not found in this project', 1;

    IF @ApproverStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @ApproverStakeholderId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That approver was not found in this project', 1;

    IF @OffSpecIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @OffSpecIssueId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That issue was not found in this project', 1;

    IF @EvidenceAttachmentId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.FileAttachment
                       WHERE FileAttachmentId = @EvidenceAttachmentId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That file was not found in this project', 1;

    INSERT INTO app.QualityRecord
        ([ProjectId], KeyDeliverableId, StageId, QualityMethod, QualityCriteria, PlannedDate,
         CompletedDate, ReviewerStakeholderId, ApproverStakeholderId, [Result], ApprovalDate,
         ApprovalNotes, OffSpecIssueId, EvidenceAttachmentId, ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@ProjectId, @KeyDeliverableId, @StageId, TRIM(@QualityMethod), @QualityCriteria,
         @PlannedDate, @CompletedDate, @ReviewerStakeholderId, @ApproverStakeholderId, @Result,
         @ApprovalDate, @ApprovalNotes, @OffSpecIssueId, @EvidenceAttachmentId,
         ISNULL(@ExportUid, NEWID()), @Now, @ActorUserId);

    DECLARE @QualityRecordId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.QualityRecord',
            CAST(@QualityRecordId AS NVARCHAR(64)),
            (SELECT QualityRecordId, [ProjectId], KeyDeliverableId, StageId, QualityMethod,
                    PlannedDate, CompletedDate, [Result], ApprovalDate, OffSpecIssueId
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
