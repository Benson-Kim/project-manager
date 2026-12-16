-- usp_GovernanceReport_SetRevisions — replace a report's revision history and return the new rows.
-- @RevisionsJson is an array of { revisionDate, previousRevisionDate, summaryOfChanges,
--   changesMarked, versionLabel }, in the order they are to appear. The whole table is replaced.
-- This exists for bringing a saved copy of a project back in: a report that was issued elsewhere
--   arrives with the history it already had, and rewriting that history is the only way to keep
--   it. Nothing in the editor calls this — a revision is otherwise written by Finalize alone.
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReportRevision (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_SetRevisions
    @ReportId      INT,
    @RevisionsJson NVARCHAR(MAX),
    @ActorUserId   INT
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

    SET @RevisionsJson = ISNULL(NULLIF(TRIM(@RevisionsJson), N''), N'[]');
    IF ISJSON(@RevisionsJson) <> 1 OR LEFT(LTRIM(@RevisionsJson), 1) <> N'['
        THROW 50004, N'VALIDATION:The revision history could not be read', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@RevisionsJson) AS j WHERE j.[type] <> 5)
        THROW 50004, N'VALIDATION:The revision history could not be read', 1;

    DECLARE @Raw TABLE (
        SortOrder            INT IDENTITY(0,1),
        RevisionDate         NVARCHAR(100),
        PreviousRevisionDate NVARCHAR(100),
        SummaryOfChanges     NVARCHAR(MAX),
        ChangesMarked        NVARCHAR(255),
        VersionLabel         NVARCHAR(20)
    );

    INSERT INTO @Raw (RevisionDate, PreviousRevisionDate, SummaryOfChanges,
                      ChangesMarked, VersionLabel)
    SELECT NULLIF(TRIM(j.RevisionDate), N''),
           NULLIF(TRIM(j.PreviousRevisionDate), N''),
           j.SummaryOfChanges,
           j.ChangesMarked,
           ISNULL(NULLIF(TRIM(j.VersionLabel), N''), N'0.1')
    FROM OPENJSON(@RevisionsJson)
         WITH (RevisionDate         NVARCHAR(100) '$.revisionDate',
               PreviousRevisionDate NVARCHAR(100) '$.previousRevisionDate',
               SummaryOfChanges     NVARCHAR(MAX) '$.summaryOfChanges',
               ChangesMarked        NVARCHAR(255) '$.changesMarked',
               VersionLabel         NVARCHAR(20)  '$.versionLabel') AS j;

    IF EXISTS (SELECT 1 FROM @Raw
               WHERE (RevisionDate IS NOT NULL AND TRY_CAST(RevisionDate AS DATE) IS NULL)
                  OR (PreviousRevisionDate IS NOT NULL AND TRY_CAST(PreviousRevisionDate AS DATE) IS NULL))
        THROW 50004, N'VALIDATION:The revision history could not be read', 1;

    DECLARE @Rows TABLE (
        SortOrder            INT NOT NULL PRIMARY KEY,
        RevisionDate         DATE,
        PreviousRevisionDate DATE,
        SummaryOfChanges     NVARCHAR(MAX),
        ChangesMarked        NVARCHAR(255),
        VersionLabel         NVARCHAR(20)
    );

    INSERT INTO @Rows (SortOrder, RevisionDate, PreviousRevisionDate, SummaryOfChanges,
                       ChangesMarked, VersionLabel)
    SELECT r.SortOrder,
           TRY_CAST(r.RevisionDate AS DATE),
           TRY_CAST(r.PreviousRevisionDate AS DATE),
           r.SummaryOfChanges,
           r.ChangesMarked,
           r.VersionLabel
    FROM @Raw AS r;

    IF EXISTS (SELECT 1 FROM @Rows WHERE RevisionDate IS NULL)
        THROW 50004, N'VALIDATION:Every revision needs the date it was made', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.GovernanceReport
                   WHERE ReportId = @ReportId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    DELETE FROM app.GovernanceReportRevision WHERE ReportId = @ReportId;

    INSERT INTO app.GovernanceReportRevision
        (ReportId, RevisionDate, PreviousRevisionDate, SummaryOfChanges,
         ChangesMarked, VersionLabel, SortOrder)
    SELECT @ReportId, RevisionDate, PreviousRevisionDate, SummaryOfChanges,
           ChangesMarked, VersionLabel, SortOrder
    FROM @Rows
    ORDER BY SortOrder;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReportRevision',
            CAST(@ReportId AS NVARCHAR(64)),
            (SELECT RevisionId, RevisionDate, VersionLabel, SortOrder
             FROM app.GovernanceReportRevision WHERE ReportId = @ReportId
             FOR JSON PATH));

    COMMIT;

    SELECT RevisionId,
           ReportId,
           RevisionDate,
           PreviousRevisionDate,
           SummaryOfChanges,
           ChangesMarked,
           VersionLabel,
           SortOrder
    FROM app.GovernanceReportRevision
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, RevisionId ASC;
END;
GO
