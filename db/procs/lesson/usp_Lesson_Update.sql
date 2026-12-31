-- usp_Lesson_Update — update one app.Lesson with rowversion concurrency.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.Lesson (migration 120). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Lesson_Update
    @LessonId         INT,
    @RowVer           BIGINT,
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
    @ActorUserId      INT,
    @ActionOwnerPersonId INT       = NULL,
    @LoggedByPersonId INT          = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.Lesson WHERE LessonId = @LessonId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Lesson not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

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

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.Lesson
         WHERE LessonId = @LessonId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Lesson not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Lesson was modified by someone else', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @RiskIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @RiskIssueId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That register entry was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT LessonId, [ProjectId], StageId, DateLogged, LoggedBy, Audience, Polarity,
                IdentifiedAsRisk, RiskIssueId, ActionOwner, ActionStatus
         FROM app.Lesson WHERE LessonId = @LessonId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    DECLARE @OldActionPersonId INT, @OldAction NVARCHAR(255), @OldLoggedPersonId INT, @OldLogged NVARCHAR(255);
    SELECT @OldActionPersonId = ActionOwnerPersonId, @OldAction = ActionOwner,
           @OldLoggedPersonId = LoggedByPersonId, @OldLogged = LoggedBy
    FROM app.Lesson WHERE LessonId = @LessonId;
    EXEC internal.usp_Person_AssertPick @PersonId = @ActionOwnerPersonId OUTPUT, @Text = @ActionOwner OUTPUT, @ActorUserId = @ActorUserId,
         @StoredPersonId = @OldActionPersonId, @StoredText = @OldAction, @KeepText = 1;
    EXEC internal.usp_Person_AssertPick @PersonId = @LoggedByPersonId OUTPUT, @Text = @LoggedBy OUTPUT, @ActorUserId = @ActorUserId,
         @StoredPersonId = @OldLoggedPersonId, @StoredText = @OldLogged, @KeepText = 1;

    UPDATE app.Lesson SET
        ActionOwnerPersonId = @ActionOwnerPersonId,
        LoggedByPersonId = @LoggedByPersonId,
        StageId          = @StageId,
        DateLogged       = @DateLogged,
        LoggedBy         = TRIM(@LoggedBy),
        Audience         = @Audience,
        Polarity         = @Polarity,
        EventText        = @EventText,
        EffectText       = @EffectText,
        CausesTrigger    = @CausesTrigger,
        EarlyWarnings    = @EarlyWarnings,
        IdentifiedAsRisk = @IdentifiedAsRisk,
        RiskIssueId      = @RiskIssueId,
        Recommendations  = @Recommendations,
        ActionOwner      = @ActionOwner,
        ActionStatus     = @ActionStatus,
        UpdatedAtUtc     = SYSUTCDATETIME(),
        UpdatedBy        = @ActorUserId
    WHERE LessonId = @LessonId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Lesson WHERE LessonId = @LessonId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Lesson not found', 1;
        THROW 50002, N'CONFLICT:Lesson was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Lesson', CAST(@LessonId AS NVARCHAR(64)), @Before,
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
