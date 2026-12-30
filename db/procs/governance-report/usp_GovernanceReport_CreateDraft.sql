-- usp_GovernanceReport_CreateDraft — start one governance report as a Draft and return it.
-- The document number is built inside the project lock from app.GovernanceSettings' pattern, so
--   two authors starting a report at the same moment cannot take the same number. The pattern's
--   four tokens are {PREFIX}, {PROJECT}, {CODE} and {SEQ}; an empty token collapses with the
--   hyphen beside it, which is the same expansion src/modules/governance/domain/doc-number.ts
--   shows the author before they press the button.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003).
-- Every id the caller supplies is checked against @ProjectId under the project lock, so a report
--   can never quote a stage, a work package or a register entry from another project.
-- A status pack ('PSR') is the one type a project run without the method also writes.
-- @OverallRag and @VisibilityScope default to the column defaults; an Internal report is hidden
--   from the project's external members by every read proc.
-- @WorkPackageIdsJson is a JSON array of the work packages' KeyDeliverableIds, in the order they
--   were picked; none or many (app.GovernanceReportWorkPackage, migration 126).
-- Entity app.GovernanceReport (migrations 121, 126, 130). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_CreateDraft
    @ProjectId                INT,
    @ReportType               VARCHAR(4),
    @Title                    NVARCHAR(255),
    @ReportDate               DATE,
    @BodyJson                 NVARCHAR(MAX),
    @StageId                  INT           = NULL,
    @WorkPackageIdsJson       NVARCHAR(MAX) = NULL,
    @RiskIssueId              INT           = NULL,
    @PeriodStart              DATE          = NULL,
    @PeriodEnd                DATE          = NULL,
    @NextRevisionDate         DATE          = NULL,
    @OwnerName                NVARCHAR(255) = NULL,
    @ClientName               NVARCHAR(255) = NULL,
    @DocumentLink             NVARCHAR(500) = NULL,
    @OverallRag               VARCHAR(10)   = 'Green',
    @VisibilityScope          VARCHAR(10)   = 'Shared',
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid                UNIQUEIDENTIFIER = NULL,
    @ActorUserId              INT,
    @OwnerPersonId            INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

    IF @ReportType NOT IN ('CKR', 'HGR', 'ESR', 'EPR', 'EXR', 'ISR', 'LER', 'PID', 'PSR')
        THROW 50004, N'VALIDATION:That is not a governance report type', 1;

    IF ISNULL(@OverallRag, '') NOT IN ('Green', 'Amber', 'Red')
        THROW 50004, N'VALIDATION:The overall status must be green, amber or red', 1;

    IF ISNULL(@VisibilityScope, '') NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:A report is either internal or shared', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @VisibilityScope = 'Internal'
       AND EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, 'Internal')
                   WHERE CanSee = 0)
        THROW 50003, N'FORBIDDEN_ROW:An external member cannot mark a report internal', 1;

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

    SET @WorkPackageIdsJson = ISNULL(NULLIF(TRIM(@WorkPackageIdsJson), N''), N'[]');
    IF ISJSON(@WorkPackageIdsJson) <> 1 OR LEFT(LTRIM(@WorkPackageIdsJson), 1) <> N'['
        THROW 50004, N'VALIDATION:The work packages could not be read', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@WorkPackageIdsJson) AS j
               WHERE j.[type] <> 2
                  OR TRY_CAST(j.[value] AS INT) IS NULL
                  OR TRY_CAST(j.[value] AS INT) <= 0)
        THROW 50004, N'VALIDATION:The work packages could not be read', 1;

    DECLARE @WorkPackages TABLE (KeyDeliverableId INT PRIMARY KEY, SortOrder INT NOT NULL);
    INSERT INTO @WorkPackages (KeyDeliverableId, SortOrder)
    SELECT TRY_CAST(j.[value] AS INT), MIN(TRY_CAST(j.[key] AS INT))
    FROM OPENJSON(@WorkPackageIdsJson) AS j
    GROUP BY TRY_CAST(j.[value] AS INT);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @AuthorName NVARCHAR(255);

    SELECT @AuthorName = DisplayName FROM auth.[User] WHERE UserId = @ActorUserId;
    IF NULLIF(TRIM(@AuthorName), N'') IS NULL
        THROW 50001, N'NOT_FOUND:Author not found', 1;

    BEGIN TRAN;

    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @OwnerName OUTPUT,
         @ActorUserId = @ActorUserId, @KeepText = 1, @KeepAmbiguous = 1;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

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

    DECLARE @Pattern NVARCHAR(120), @Prefix NVARCHAR(32);
    SELECT @Pattern = DocumentNumberPattern, @Prefix = DocumentPrefix
    FROM app.GovernanceSettings WHERE SettingsId = 1;
    SET @Pattern = ISNULL(NULLIF(TRIM(@Pattern), N''), N'{PREFIX}-{PROJECT}-{CODE}-{SEQ}');
    SET @Prefix  = ISNULL(TRIM(@Prefix), N'');

    -- The project's code, or without one a short token from its name, never the name cut off
    -- part-way: its words' initials, or a one-word name itself, in capitals, at most eight
    -- characters. projectToken() in domain/doc-number.ts makes the same token for the preview.
    DECLARE @ProjectToken NVARCHAR(64), @ProjectName NVARCHAR(400);
    SELECT @ProjectToken = NULLIF(TRIM(p.ProjectCode), N''), @ProjectName = p.[ProjectName]
    FROM app.Project p WHERE p.ProjectId = @ProjectId;

    IF @ProjectToken IS NULL
    BEGIN
        DECLARE @Name NVARCHAR(400) = ISNULL(@ProjectName, N''), @At INT = 1, @Ch NCHAR(1),
                @WordCount INT = 0, @WordCounted BIT = 0,
                @Initials NVARCHAR(400) = N'', @FirstWord NVARCHAR(400) = N'';
        WHILE @At <= LEN(@Name)
        BEGIN
            SET @Ch = SUBSTRING(@Name, @At, 1);
            IF UNICODE(@Ch) = 32
                SET @WordCounted = 0;
            ELSE IF @Ch COLLATE Latin1_General_BIN LIKE N'[A-Za-z0-9]'
            BEGIN
                IF @WordCounted = 0
                BEGIN
                    SET @WordCount += 1;
                    SET @WordCounted = 1;
                    SET @Initials += @Ch;
                END;
                IF @WordCount = 1
                    SET @FirstWord += @Ch;
            END;
            SET @At += 1;
        END;

        SET @ProjectToken = CASE WHEN @WordCount = 1 THEN @FirstWord ELSE @Initials END;
        SET @ProjectToken = LEFT(UPPER(ISNULL(@ProjectToken, N'')), 8);
    END;

    DECLARE @Seq INT;
    SELECT @Seq = COUNT(*) + 1 FROM app.GovernanceReport
    WHERE ProjectId = @ProjectId AND ReportType = @ReportType AND IsDeleted = 0;

    DECLARE @DocumentNumber NVARCHAR(120) = @Pattern;
    SET @DocumentNumber = REPLACE(@DocumentNumber, N'{PREFIX}', @Prefix);
    SET @DocumentNumber = REPLACE(@DocumentNumber, N'{PROJECT}', ISNULL(@ProjectToken, N''));
    SET @DocumentNumber = REPLACE(@DocumentNumber, N'{CODE}', @ReportType);
    SET @DocumentNumber = REPLACE(@DocumentNumber, N'{SEQ}',
                                  RIGHT(N'0000' + CAST(@Seq AS NVARCHAR(10)), 4));

    -- An empty token leaves a doubled, leading or trailing separator behind; take them out.
    WHILE CHARINDEX(N'--', @DocumentNumber) > 0
        SET @DocumentNumber = REPLACE(@DocumentNumber, N'--', N'-');
    SET @DocumentNumber = TRIM(N'-' FROM TRIM(@DocumentNumber));
    IF NULLIF(@DocumentNumber, N'') IS NULL
        SET @DocumentNumber = @ReportType + N'-' + RIGHT(N'0000' + CAST(@Seq AS NVARCHAR(10)), 4);

    -- A number the pattern produced twice (a renamed project, a deleted report) gets a suffix.
    DECLARE @Candidate NVARCHAR(120) = @DocumentNumber, @Attempt INT = 1;
    WHILE EXISTS (SELECT 1 FROM app.GovernanceReport
                  WHERE ProjectId = @ProjectId AND DocumentNumber = @Candidate AND IsDeleted = 0)
    BEGIN
        SET @Attempt = @Attempt + 1;
        SET @Candidate = LEFT(@DocumentNumber, 110) + N'-' + CAST(@Attempt AS NVARCHAR(6));
    END;
    SET @DocumentNumber = @Candidate;

    INSERT INTO app.GovernanceReport
        ([ProjectId], ReportType, StageId, RiskIssueId, Title,
         DocumentNumber, VersionLabel, ReleaseState, ReportDate, PeriodStart, PeriodEnd,
         NextRevisionDate, AuthorUserId, AuthorName, OwnerName, OwnerPersonId, ClientName, DocumentLink,
         BodyJson, OverallRag, VisibilityScope, ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@ProjectId, @ReportType, @StageId, @RiskIssueId, TRIM(@Title),
         @DocumentNumber, N'0.1', N'Draft', @ReportDate, @PeriodStart, @PeriodEnd,
         @NextRevisionDate, @ActorUserId, @AuthorName, @OwnerName, @OwnerPersonId, @ClientName, @DocumentLink,
         @BodyJson, @OverallRag, @VisibilityScope, ISNULL(@ExportUid, NEWID()), @Now, @ActorUserId);

    DECLARE @ReportId INT = SCOPE_IDENTITY();

    INSERT INTO app.GovernanceReportWorkPackage (ReportId, KeyDeliverableId, SortOrder)
    SELECT @ReportId, KeyDeliverableId, SortOrder FROM @WorkPackages;

    INSERT INTO app.GovernanceReportRevision
        (ReportId, RevisionDate, PreviousRevisionDate, SummaryOfChanges, VersionLabel, SortOrder)
    VALUES (@ReportId, @ReportDate, NULL, N'First draft', N'0.1', 0);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.GovernanceReport', CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ReportId, [ProjectId], ReportType, DocumentNumber, VersionLabel, ReleaseState,
                    ReportDate, AuthorUserId, OverallRag, VisibilityScope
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
