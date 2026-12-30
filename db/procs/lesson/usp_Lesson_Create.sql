-- usp_Lesson_Create — insert one app.Lesson and return the new row.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003).
-- Every id the caller supplies is checked against @ProjectId under the project lock, so a lesson
--   can never quote a stage or a register entry from another project.
-- Entity app.Lesson (migration 120). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Lesson_Create
    @ProjectId        INT,
    @DateLogged       DATE,
    @LoggedBy         NVARCHAR(255),
    @EventText        NVARCHAR(MAX),
    @Recommendations  NVARCHAR(MAX),
    @StageId          INT           = NULL,
    @Audience         NVARCHAR(30)  = N'Project',
    @Polarity         NVARCHAR(20)  = N'Negative',
    @EffectText       NVARCHAR(MAX) = NULL,
    @CausesTrigger    NVARCHAR(MAX) = NULL,
    @EarlyWarnings    NVARCHAR(MAX) = NULL,
    @IdentifiedAsRisk BIT           = 0,
    @RiskIssueId      INT           = NULL,
    @ActionOwner      NVARCHAR(255) = NULL,
    @ActionStatus     NVARCHAR(30)  = N'Open',
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid        UNIQUEIDENTIFIER = NULL,
    @ActorUserId      INT,
    @ActionOwnerPersonId INT       = NULL,
    @LoggedByPersonId INT          = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

    IF @DateLogged IS NULL
        THROW 50004, N'VALIDATION:A lesson needs the date it was logged', 1;

    IF NULLIF(TRIM(@LoggedBy), N'') IS NULL
        THROW 50004, N'VALIDATION:A lesson needs the name of whoever logged it', 1;

    IF NULLIF(TRIM(@EventText), N'') IS NULL
        THROW 50004, N'VALIDATION:A lesson needs the event it came from', 1;

    IF NULLIF(TRIM(@Recommendations), N'') IS NULL
        THROW 50004, N'VALIDATION:A lesson needs a recommendation', 1;

    SET @Audience = ISNULL(NULLIF(TRIM(@Audience), N''), N'Project');
    IF @Audience NOT IN (N'Project', N'User', N'Supplier', N'Corporate', N'Programme')
        THROW 50004, N'VALIDATION:That is not a lesson audience', 1;

    SET @Polarity = ISNULL(NULLIF(TRIM(@Polarity), N''), N'Negative');
    IF @Polarity NOT IN (N'Positive', N'Negative')
        THROW 50004, N'VALIDATION:That is not a lesson polarity', 1;

    SET @ActionStatus = ISNULL(NULLIF(TRIM(@ActionStatus), N''), N'Open');
    IF @ActionStatus NOT IN (N'Open', N'In Progress', N'Embedded', N'Closed')
        THROW 50004, N'VALIDATION:That is not a lesson action status', 1;

    SET @IdentifiedAsRisk = ISNULL(@IdentifiedAsRisk, 0);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @RiskIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @RiskIssueId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That register entry was not found in this project', 1;

    -- A transfer file's name two people share is kept as text rather than refusing the file.
    DECLARE @FromFile BIT = CASE WHEN @ExportUid IS NULL THEN 0 ELSE 1 END;
    EXEC internal.usp_Person_AssertPick @PersonId = @ActionOwnerPersonId OUTPUT, @Text = @ActionOwner OUTPUT, @ActorUserId = @ActorUserId,
         @KeepText = 1, @KeepAmbiguous = @FromFile;
    EXEC internal.usp_Person_AssertPick @PersonId = @LoggedByPersonId OUTPUT, @Text = @LoggedBy OUTPUT, @ActorUserId = @ActorUserId,
         @KeepText = 1, @KeepAmbiguous = @FromFile;

    INSERT INTO app.Lesson
        (ActionOwnerPersonId, LoggedByPersonId, [ProjectId], StageId, DateLogged, LoggedBy, Audience, Polarity, EventText, EffectText,
         CausesTrigger, EarlyWarnings, IdentifiedAsRisk, RiskIssueId, Recommendations, ActionOwner,
         ActionStatus, ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@ActionOwnerPersonId, @LoggedByPersonId, @ProjectId, @StageId, @DateLogged, TRIM(@LoggedBy), @Audience, @Polarity,
         @EventText, @EffectText, @CausesTrigger, @EarlyWarnings, @IdentifiedAsRisk, @RiskIssueId,
         @Recommendations, @ActionOwner, @ActionStatus, ISNULL(@ExportUid, NEWID()),
         @Now, @ActorUserId);

    DECLARE @LessonId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.Lesson', CAST(@LessonId AS NVARCHAR(64)),
            (SELECT LessonId, [ProjectId], StageId, DateLogged, LoggedBy, Audience, Polarity,
                    IdentifiedAsRisk, RiskIssueId, ActionOwner, ActionStatus
             FROM app.Lesson WHERE LessonId = @LessonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.Lesson', @EntityId = @LessonId;

    COMMIT;

    SELECT l.LessonId,
           l.[ProjectId],
           l.StageId,
           s.[Name] AS StageName,
           l.DateLogged,
           l.LoggedBy,
           l.Audience,
           l.Polarity,
           l.EventText,
           l.EffectText,
           l.CausesTrigger,
           l.EarlyWarnings,
           l.IdentifiedAsRisk,
           l.RiskIssueId,
           r.[Description] AS RiskIssueDescription,
           l.Recommendations,
           l.ActionOwner,
           l.ActionStatus,
           l.CreatedAtUtc,
           l.UpdatedAtUtc,
           CAST(l.RowVer AS BIGINT) AS RowVer,
           l.ActionOwnerPersonId,
           l.LoggedByPersonId
    FROM app.Lesson AS l
    LEFT JOIN app.ProjectStage s ON s.StageId = l.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = l.RiskIssueId AND r.IsDeleted = 0
    WHERE l.LessonId = @LessonId;
END;
GO
