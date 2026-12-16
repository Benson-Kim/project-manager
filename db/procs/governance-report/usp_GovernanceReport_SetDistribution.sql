-- usp_GovernanceReport_SetDistribution — replace a report's distribution list and return it.
-- @DistributionJson is an array of { stakeholderId, name, title, dateOfIssue, versionLabel } in
--   the order they are to appear. The whole table is replaced, so a row the author removed in the
--   editor is removed here.
-- Every stakeholderId is checked against the report's own project under the project lock, so a
--   document cannot be addressed to another project's stakeholder.
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReportDistribution (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_SetDistribution
    @ReportId         INT,
    @DistributionJson NVARCHAR(MAX),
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

    SET @DistributionJson = ISNULL(NULLIF(TRIM(@DistributionJson), N''), N'[]');
    IF ISJSON(@DistributionJson) <> 1 OR LEFT(LTRIM(@DistributionJson), 1) <> N'['
        THROW 50004, N'VALIDATION:The distribution list could not be read', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@DistributionJson) AS j WHERE j.[type] <> 5)
        THROW 50004, N'VALIDATION:The distribution list could not be read', 1;

    DECLARE @Raw TABLE (
        SortOrder     INT IDENTITY(0,1),
        StakeholderId NVARCHAR(100),
        [Name]        NVARCHAR(255),
        Title         NVARCHAR(255),
        DateOfIssue   NVARCHAR(100),
        VersionLabel  NVARCHAR(20)
    );

    INSERT INTO @Raw (StakeholderId, [Name], Title, DateOfIssue, VersionLabel)
    SELECT NULLIF(TRIM(j.StakeholderId), N''),
           TRIM(j.[Name]),
           j.Title,
           NULLIF(TRIM(j.DateOfIssue), N''),
           j.VersionLabel
    FROM OPENJSON(@DistributionJson)
         WITH (StakeholderId NVARCHAR(100) '$.stakeholderId',
               [Name]        NVARCHAR(255) '$.name',
               Title         NVARCHAR(255) '$.title',
               DateOfIssue   NVARCHAR(100) '$.dateOfIssue',
               VersionLabel  NVARCHAR(20)  '$.versionLabel') AS j;

    IF EXISTS (SELECT 1 FROM @Raw
               WHERE (StakeholderId IS NOT NULL
                      AND (TRY_CAST(StakeholderId AS INT) IS NULL OR TRY_CAST(StakeholderId AS INT) <= 0))
                  OR (DateOfIssue IS NOT NULL AND TRY_CAST(DateOfIssue AS DATE) IS NULL))
        THROW 50004, N'VALIDATION:The distribution list could not be read', 1;

    DECLARE @Rows TABLE (
        SortOrder     INT NOT NULL PRIMARY KEY,
        StakeholderId INT,
        [Name]        NVARCHAR(255),
        Title         NVARCHAR(255),
        DateOfIssue   DATE,
        VersionLabel  NVARCHAR(20)
    );

    INSERT INTO @Rows (SortOrder, StakeholderId, [Name], Title, DateOfIssue, VersionLabel)
    SELECT r.SortOrder,
           TRY_CAST(r.StakeholderId AS INT),
           r.[Name],
           r.Title,
           TRY_CAST(r.DateOfIssue AS DATE),
           r.VersionLabel
    FROM @Raw AS r;

    IF EXISTS (SELECT 1 FROM @Rows WHERE NULLIF(TRIM([Name]), N'') IS NULL)
        THROW 50004, N'VALIDATION:Everyone on the distribution list needs a name', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.GovernanceReport
                   WHERE ReportId = @ReportId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    IF EXISTS (
        SELECT 1 FROM @Rows x
        WHERE x.StakeholderId IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM app.Stakeholder s
                          WHERE s.StakeholderId = x.StakeholderId
                            AND s.ProjectId = @ProjectId AND s.IsDeleted = 0))
        THROW 50004, N'VALIDATION:That stakeholder was not found in this project', 1;

    DELETE FROM app.GovernanceReportDistribution WHERE ReportId = @ReportId;

    INSERT INTO app.GovernanceReportDistribution
        (ReportId, StakeholderId, [Name], Title, DateOfIssue, VersionLabel, SortOrder)
    SELECT @ReportId, StakeholderId, [Name], Title, DateOfIssue, VersionLabel, SortOrder
    FROM @Rows
    ORDER BY SortOrder;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReportDistribution',
            CAST(@ReportId AS NVARCHAR(64)),
            (SELECT DistributionId, StakeholderId, [Name], VersionLabel
             FROM app.GovernanceReportDistribution WHERE ReportId = @ReportId
             FOR JSON PATH));

    COMMIT;

    SELECT DistributionId,
           ReportId,
           StakeholderId,
           [Name],
           Title,
           DateOfIssue,
           VersionLabel,
           SortOrder
    FROM app.GovernanceReportDistribution
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, DistributionId ASC;
END;
GO
