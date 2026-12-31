-- usp_GovernanceReport_Update — edit one Draft governance report and return the saved row.
-- A Final report is immutable: its content is the record the board approved, so an update of one
--   is refused (50004) rather than silently ignored. Use a new draft at the next version instead.
-- This proc never writes ReleaseState, SnapshotJson or the finalisation stamps — that is
--   usp_GovernanceReport_Finalize — and never writes the document number, which is taken once.
-- RowVer is checked on the lock and again in the UPDATE (50002).
-- @WorkPackageIdsJson, a JSON array of KeyDeliverableIds in the order picked, replaces the report's
--   work packages (app.GovernanceReportWorkPackage, migration 126); NULL leaves them as they are.
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- @OverallRag and @VisibilityScope NULL keep what the report holds.
-- Entity app.GovernanceReport (migrations 121, 130). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_Update
    @ReportId                 INT,
    @RowVer                   BIGINT,
    @Title                    NVARCHAR(255),
    @ReportDate               DATE,
    @BodyJson                 NVARCHAR(MAX),
    @StageId                  INT           = NULL,
    @WorkPackageIdsJson       NVARCHAR(MAX) = NULL,
    @RiskIssueId              INT           = NULL,
    @PeriodStart              DATE          = NULL,
    @PeriodEnd                DATE          = NULL,
    @NextRevisionDate         DATE          = NULL,
    @VersionLabel             NVARCHAR(20)  = NULL,
    @OwnerName                NVARCHAR(255) = NULL,
    @ClientName               NVARCHAR(255) = NULL,
    @DocumentLink             NVARCHAR(500) = NULL,
    @OverallRag               VARCHAR(10)   = NULL,
    @VisibilityScope          VARCHAR(10)   = NULL,
    @ActorUserId              INT,
    @OwnerPersonId            INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @OverallRag IS NOT NULL AND @OverallRag NOT IN ('Green', 'Amber', 'Red')
        THROW 50004, N'VALIDATION:The overall status must be green, amber or red', 1;

    IF @VisibilityScope IS NOT NULL AND @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:A report is either internal or shared', 1;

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

    IF @VisibilityScope = 'Internal'
       AND EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ScopeRole, @ActorUserId, @ProjectId, 'Internal')
                   WHERE CanSee = 0)
        THROW 50003, N'FORBIDDEN_ROW:An external member cannot mark a report internal', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A report needs a title', 1;

    IF @ReportDate IS NULL
        THROW 50004, N'VALIDATION:A report needs its date', 1;

    IF NULLIF(TRIM(@BodyJson), N'') IS NULL
        THROW 50004, N'VALIDATION:A report needs its content', 1;

    IF ISJSON(@BodyJson) <> 1 OR LEFT(LTRIM(@BodyJson), 1) <> N'{'
        THROW 50004, N'VALIDATION:The report content could not be read', 1;

    IF @PeriodStart IS NOT NULL AND @PeriodEnd IS NOT NULL AND @PeriodEnd < @PeriodStart
        THROW 50004, N'VALIDATION:A reporting period cannot end before it starts', 1;

    IF @WorkPackageIdsJson IS NOT NULL
    BEGIN
        IF ISJSON(@WorkPackageIdsJson) <> 1 OR LEFT(LTRIM(@WorkPackageIdsJson), 1) <> N'['
            THROW 50004, N'VALIDATION:The work packages could not be read', 1;

        IF EXISTS (SELECT 1 FROM OPENJSON(@WorkPackageIdsJson) AS j
                   WHERE j.[type] <> 2
                      OR TRY_CAST(j.[value] AS INT) IS NULL
                      OR TRY_CAST(j.[value] AS INT) <= 0)
            THROW 50004, N'VALIDATION:The work packages could not be read', 1;
    END;

    DECLARE @WorkPackages TABLE (KeyDeliverableId INT PRIMARY KEY, SortOrder INT NOT NULL);
    INSERT INTO @WorkPackages (KeyDeliverableId, SortOrder)
    SELECT TRY_CAST(j.[value] AS INT), MIN(TRY_CAST(j.[key] AS INT))
    FROM OPENJSON(ISNULL(@WorkPackageIdsJson, N'[]')) AS j
    GROUP BY TRY_CAST(j.[value] AS INT);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @OldOwnerPersonId INT, @OldOwnerName NVARCHAR(255);
    SELECT @OldOwnerPersonId = OwnerPersonId, @OldOwnerName = [OwnerName]
    FROM app.GovernanceReport WHERE ReportId = @ReportId;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @OwnerName OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldOwnerPersonId, @StoredText = @OldOwnerName, @KeepText = 1;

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

    IF EXISTS (SELECT 1 FROM @WorkPackages AS w
               WHERE NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS k
                                 WHERE k.KeyDeliverableId = w.KeyDeliverableId
                                   AND k.ProjectId = @ProjectId AND k.IsDeleted = 0))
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
        RiskIssueId              = @RiskIssueId,
        PeriodStart              = @PeriodStart,
        PeriodEnd                = @PeriodEnd,
        NextRevisionDate         = @NextRevisionDate,
        VersionLabel             = ISNULL(NULLIF(TRIM(@VersionLabel), N''), VersionLabel),
        OwnerName                = @OwnerName,
        OwnerPersonId            = @OwnerPersonId,
        ClientName               = @ClientName,
        DocumentLink             = @DocumentLink,
        OverallRag               = ISNULL(@OverallRag, OverallRag),
        VisibilityScope          = ISNULL(@VisibilityScope, VisibilityScope),
        UpdatedAtUtc             = @Now,
        UpdatedBy                = @ActorUserId
    WHERE ReportId = @ReportId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    IF @WorkPackageIdsJson IS NOT NULL
    BEGIN
        DELETE FROM app.GovernanceReportWorkPackage WHERE ReportId = @ReportId;
        INSERT INTO app.GovernanceReportWorkPackage (ReportId, KeyDeliverableId, SortOrder)
        SELECT @ReportId, KeyDeliverableId, SortOrder FROM @WorkPackages;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReport', CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ReportId, [ProjectId], ReportType, DocumentNumber, VersionLabel, ReleaseState,
                    ReportDate, StageId, RiskIssueId, OverallRag, VisibilityScope,
                    (SELECT KeyDeliverableId FROM app.GovernanceReportWorkPackage
                     WHERE ReportId = @ReportId ORDER BY SortOrder
                     FOR JSON PATH) AS WorkPackages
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
           g.OverallRag,
           g.VisibilityScope,
           g.ReportDate,
           g.PeriodStart,
           g.PeriodEnd,
           g.NextRevisionDate,
           g.AuthorUserId,
           g.AuthorName,
           g.OwnerName,
           g.OwnerPersonId,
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
