-- usp_GovernanceReport_Update — edit one Draft governance report and return the saved row.
-- A Final report is immutable: its content is the record the board approved, so an update of one
--   is refused (50004) rather than silently ignored. Use a new draft at the next version instead.
-- This proc never writes ReleaseState, SnapshotJson or the finalisation stamps — that is
--   usp_GovernanceReport_Finalize — and never writes the document number, which is taken once.
-- RowVer is checked on the lock and again in the UPDATE (50002).
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReport (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_Update
    @ReportId                 INT,
    @RowVer                   BIGINT,
    @Title                    NVARCHAR(255),
    @ReportDate               DATE,
    @BodyJson                 NVARCHAR(MAX),
    @StageId                  INT           = NULL,
    @WorkPackageDeliverableId INT           = NULL,
    @RiskIssueId              INT           = NULL,
    @PeriodStart              DATE          = NULL,
    @PeriodEnd                DATE          = NULL,
    @NextRevisionDate         DATE          = NULL,
    @VersionLabel             NVARCHAR(20)  = NULL,
    @OwnerName                NVARCHAR(255) = NULL,
    @ClientName               NVARCHAR(255) = NULL,
    @DocumentLink             NVARCHAR(500) = NULL,
    @ActorUserId              INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = ProjectId FROM app.GovernanceReport
    WHERE ReportId = @ReportId AND IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A report needs a title', 1;

    IF @ReportDate IS NULL
        THROW 50004, N'VALIDATION:A report needs its date', 1;

    IF NULLIF(TRIM(@BodyJson), N'') IS NULL
        THROW 50004, N'VALIDATION:A report needs its content', 1;

    IF ISJSON(@BodyJson) <> 1
        THROW 50004, N'VALIDATION:The report content could not be read', 1;

    IF @PeriodStart IS NOT NULL AND @PeriodEnd IS NOT NULL AND @PeriodEnd < @PeriodStart
        THROW 50004, N'VALIDATION:A reporting period cannot end before it starts', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    DECLARE @State NVARCHAR(10), @CurrentRowVer BIGINT;
    SELECT @State = ReleaseState, @CurrentRowVer = CAST(RowVer AS BIGINT)
    FROM app.GovernanceReport WITH (UPDLOCK, HOLDLOCK)
    WHERE ReportId = @ReportId AND IsDeleted = 0;

    IF @State IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    IF @State = N'Final'
        THROW 50004, N'VALIDATION:A report released as final can no longer be edited', 1;

    IF @CurrentRowVer <> @RowVer
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @WorkPackageDeliverableId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                       WHERE KeyDeliverableId = @WorkPackageDeliverableId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That work package was not found in this project', 1;

    IF @RiskIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @RiskIssueId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That register entry was not found in this project', 1;

    UPDATE app.GovernanceReport
    SET Title                    = TRIM(@Title),
        ReportDate               = @ReportDate,
        BodyJson                 = @BodyJson,
        StageId                  = @StageId,
        WorkPackageDeliverableId = @WorkPackageDeliverableId,
        RiskIssueId              = @RiskIssueId,
        PeriodStart              = @PeriodStart,
        PeriodEnd                = @PeriodEnd,
        NextRevisionDate         = @NextRevisionDate,
        VersionLabel             = ISNULL(NULLIF(TRIM(@VersionLabel), N''), VersionLabel),
        OwnerName                = @OwnerName,
        ClientName               = @ClientName,
        DocumentLink             = @DocumentLink,
        UpdatedAtUtc             = @Now,
        UpdatedBy                = @ActorUserId
    WHERE ReportId = @ReportId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReport', CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ReportId, [ProjectId], ReportType, DocumentNumber, VersionLabel, ReleaseState,
                    ReportDate, StageId, WorkPackageDeliverableId, RiskIssueId
             FROM app.GovernanceReport WHERE ReportId = @ReportId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT g.ReportId,
           g.[ProjectId],
           g.ReportType,
           g.StageId,
           s.[Name] AS StageName,
           g.WorkPackageDeliverableId,
           d.KeyRequirement AS WorkPackageName,
           g.RiskIssueId,
           r.[Description] AS RiskIssueDescription,
           g.Title,
           g.DocumentNumber,
           g.VersionLabel,
           g.ReleaseState,
           g.ReportDate,
           g.PeriodStart,
           g.PeriodEnd,
           g.NextRevisionDate,
           g.AuthorUserId,
           g.AuthorName,
           g.OwnerName,
           g.ClientName,
           g.DocumentLink,
           g.FinalizedAtUtc,
           g.FinalizedByUserId,
           g.CreatedAtUtc,
           g.UpdatedAtUtc,
           CAST(g.RowVer AS BIGINT) AS RowVer
    FROM app.GovernanceReport AS g
    LEFT JOIN app.ProjectStage s ON s.StageId = g.StageId AND s.IsDeleted = 0
    LEFT JOIN app.KeyDeliverable d
           ON d.KeyDeliverableId = g.WorkPackageDeliverableId AND d.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = g.RiskIssueId AND r.IsDeleted = 0
    WHERE g.ReportId = @ReportId;
END;
GO
