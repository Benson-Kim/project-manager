-- usp_FollowOnAction_Update — update one app.FollowOnAction with rowversion concurrency.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.FollowOnAction (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FollowOnAction_Update
    @FollowOnActionId INT,
    @RowVer           BIGINT,
    @Title            NVARCHAR(255),
    @StageId          INT           = NULL,
    @RiskIssueId      INT           = NULL,
    @Description      NVARCHAR(MAX) = NULL,
    @AssignedOwner    NVARCHAR(255) = NULL,
    @TargetDate       DATE          = NULL,
    @Status           NVARCHAR(30)  = N'Open',
    @HandoverNotes    NVARCHAR(MAX) = NULL,
    @ActorUserId      INT,
    @OwnerPersonId    INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.FollowOnAction WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Follow-on action not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A follow-on action needs a title', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Open');
    IF @Status NOT IN (N'Open', N'Assigned', N'Completed')
        THROW 50004, N'VALIDATION:That is not a follow-on action status', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.FollowOnAction
         WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Follow-on action not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Follow-on action was modified by someone else', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @RiskIssueId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.RiskIssue
                       WHERE RiskIssueId = @RiskIssueId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That issue was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT FollowOnActionId, [ProjectId], StageId, RiskIssueId, Title, AssignedOwner,
                TargetDate, [Status]
         FROM app.FollowOnAction WHERE FollowOnActionId = @FollowOnActionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    DECLARE @OldOwnerPersonId INT, @OldOwner NVARCHAR(255);
    SELECT @OldOwnerPersonId = OwnerPersonId, @OldOwner = AssignedOwner
    FROM app.FollowOnAction WHERE FollowOnActionId = @FollowOnActionId;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @AssignedOwner OUTPUT, @ActorUserId = @ActorUserId,
         @StoredPersonId = @OldOwnerPersonId, @StoredText = @OldOwner, @KeepText = 1;

    UPDATE app.FollowOnAction SET
        OwnerPersonId = @OwnerPersonId,
        StageId       = @StageId,
        RiskIssueId   = @RiskIssueId,
        Title         = TRIM(@Title),
        [Description] = @Description,
        AssignedOwner = @AssignedOwner,
        TargetDate    = @TargetDate,
        [Status]      = @Status,
        HandoverNotes = @HandoverNotes,
        UpdatedAtUtc  = SYSUTCDATETIME(),
        UpdatedBy     = @ActorUserId
    WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.FollowOnAction
                       WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Follow-on action not found', 1;
        THROW 50002, N'CONFLICT:Follow-on action was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.FollowOnAction',
            CAST(@FollowOnActionId AS NVARCHAR(64)), @Before,
            (SELECT FollowOnActionId, [ProjectId], StageId, RiskIssueId, Title, AssignedOwner,
                    TargetDate, [Status]
             FROM app.FollowOnAction WHERE FollowOnActionId = @FollowOnActionId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.FollowOnAction', @EntityId = @FollowOnActionId;

    COMMIT;

    SELECT f.FollowOnActionId,
           f.[ProjectId],
           f.StageId,
           s.[Name] AS StageName,
           f.RiskIssueId,
           r.[Description] AS IssueDescription,
           f.Title,
           f.[Description],
           f.AssignedOwner,
           f.TargetDate,
           f.[Status],
           f.HandoverNotes,
           f.CreatedAtUtc,
           f.UpdatedAtUtc,
           CAST(f.RowVer AS BIGINT) AS RowVer,
           f.OwnerPersonId
    FROM app.FollowOnAction AS f
    LEFT JOIN app.ProjectStage s ON s.StageId = f.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = f.RiskIssueId AND r.IsDeleted = 0
    WHERE f.FollowOnActionId = @FollowOnActionId;
END;
GO
