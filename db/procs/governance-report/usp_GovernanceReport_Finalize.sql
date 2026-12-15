-- usp_GovernanceReport_Finalize — release one Draft report as Final and freeze what it says.
-- @SnapshotJson is what the registers read at this moment, gathered by the caller and written
--   here once. From this point the report is immutable: usp_GovernanceReport_Update refuses it,
--   and the exports read SnapshotJson in place of the live registers, so a document the board
--   signed keeps saying what it said when they signed it.
-- A report already Final is refused (50004) rather than re-frozen. RowVer is checked on the lock
--   and again in the UPDATE (50002).
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReport (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_Finalize
    @ReportId         INT,
    @RowVer           BIGINT,
    @SnapshotJson     NVARCHAR(MAX),
    @VersionLabel     NVARCHAR(20)  = NULL,
    @SummaryOfChanges NVARCHAR(MAX) = NULL,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ProjectId INT, @ReportScope VARCHAR(10);
    SELECT @ProjectId = ProjectId, @ReportScope = VisibilityScope FROM app.GovernanceReport
    WHERE ReportId = @ReportId AND IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    -- An Internal report does not exist for an external member of its project.
    DECLARE @ScopeRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ScopeRole OUTPUT;
    IF EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ScopeRole, @ActorUserId, @ProjectId, @ReportScope)
               WHERE CanSee = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@SnapshotJson), N'') IS NULL
        THROW 50004, N'VALIDATION:A final report needs the record it is frozen from', 1;

    IF ISJSON(@SnapshotJson) <> 1
        THROW 50004, N'VALIDATION:The frozen record could not be read', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    DECLARE @State NVARCHAR(10), @CurrentRowVer BIGINT, @ReportDate DATE, @PreviousVersion NVARCHAR(20);
    SELECT @State = ReleaseState,
           @CurrentRowVer = CAST(RowVer AS BIGINT),
           @ReportDate = ReportDate,
           @PreviousVersion = VersionLabel
    FROM app.GovernanceReport WITH (UPDLOCK, HOLDLOCK)
    WHERE ReportId = @ReportId AND IsDeleted = 0;

    IF @State IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    IF @State = N'Final'
        THROW 50004, N'VALIDATION:This report has already been released as final', 1;

    IF @CurrentRowVer <> @RowVer
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    SET @VersionLabel = ISNULL(NULLIF(TRIM(@VersionLabel), N''), N'1.0');

    UPDATE app.GovernanceReport
    SET ReleaseState      = N'Final',
        SnapshotJson      = @SnapshotJson,
        VersionLabel      = @VersionLabel,
        FinalizedAtUtc    = @Now,
        FinalizedByUserId = @ActorUserId,
        UpdatedAtUtc      = @Now,
        UpdatedBy         = @ActorUserId
    WHERE ReportId = @ReportId
      AND IsDeleted = 0
      AND ReleaseState = N'Draft'
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    DECLARE @PreviousRevisionDate DATE;
    SELECT @PreviousRevisionDate = MAX(RevisionDate)
    FROM app.GovernanceReportRevision WHERE ReportId = @ReportId;

    INSERT INTO app.GovernanceReportRevision
        (ReportId, RevisionDate, PreviousRevisionDate, SummaryOfChanges, VersionLabel, SortOrder)
    SELECT @ReportId,
           @ReportDate,
           @PreviousRevisionDate,
           ISNULL(NULLIF(TRIM(@SummaryOfChanges), N''), N'Released as final'),
           @VersionLabel,
           ISNULL(MAX(SortOrder), -1) + 1
    FROM app.GovernanceReportRevision WHERE ReportId = @ReportId;

    -- The approvals and distribution rows are issued against the version that was released.
    UPDATE app.GovernanceReportApproval
    SET VersionLabel = @VersionLabel
    WHERE ReportId = @ReportId AND (VersionLabel IS NULL OR VersionLabel = @PreviousVersion);

    UPDATE app.GovernanceReportDistribution
    SET VersionLabel = @VersionLabel
    WHERE ReportId = @ReportId AND (VersionLabel IS NULL OR VersionLabel = @PreviousVersion);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReport', CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ReportId, [ProjectId], ReportType, DocumentNumber, VersionLabel, ReleaseState,
                    FinalizedAtUtc, FinalizedByUserId
             FROM app.GovernanceReport WHERE ReportId = @ReportId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT g.ReportId,
           g.[ProjectId],
           g.ReportType,
           g.StageId,
           s.[Name] AS StageName,
           (SELECT w.KeyDeliverableId AS id, kd.KeyRequirement AS [name]
            FROM app.GovernanceReportWorkPackage AS w
            JOIN app.KeyDeliverable AS kd
              ON kd.KeyDeliverableId = w.KeyDeliverableId AND kd.IsDeleted = 0
            WHERE w.ReportId = g.ReportId
            ORDER BY w.SortOrder, w.KeyDeliverableId
            FOR JSON PATH) AS WorkPackagesJson,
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
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = g.RiskIssueId AND r.IsDeleted = 0
    WHERE g.ReportId = @ReportId;
END;
GO
