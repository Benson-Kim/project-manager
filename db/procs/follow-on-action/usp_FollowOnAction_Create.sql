-- usp_FollowOnAction_Create — insert one app.FollowOnAction and return the new row.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003),
--   because a follow-on action is what closure hands to the organisation.
-- Every id the caller supplies is checked against @ProjectId under the project lock, so an action
--   can never quote a stage or an issue from another project.
-- Entity app.FollowOnAction (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FollowOnAction_Create
    @ProjectId     INT,
    @Title         NVARCHAR(255),
    @StageId       INT           = NULL,
    @RiskIssueId   INT           = NULL,
    @Description   NVARCHAR(MAX) = NULL,
    @AssignedOwner NVARCHAR(255) = NULL,
    @TargetDate    DATE          = NULL,
    @Status        NVARCHAR(30)  = N'Open',
    @HandoverNotes NVARCHAR(MAX) = NULL,
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid     UNIQUEIDENTIFIER = NULL,
    @ActorUserId   INT,
    @OwnerPersonId INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A follow-on action needs a title', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Open');
    IF @Status NOT IN (N'Open', N'Assigned', N'Completed')
        THROW 50004, N'VALIDATION:That is not a follow-on action status', 1;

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
        THROW 50004, N'VALIDATION:That issue was not found in this project', 1;

    -- A transfer file's name two people share is kept as text rather than refusing the file.
    DECLARE @FromFile BIT = CASE WHEN @ExportUid IS NULL THEN 0 ELSE 1 END;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @AssignedOwner OUTPUT, @ActorUserId = @ActorUserId,
         @KeepText = 1, @KeepAmbiguous = @FromFile;

    INSERT INTO app.FollowOnAction
        (OwnerPersonId, [ProjectId], StageId, RiskIssueId, Title, [Description], AssignedOwner, TargetDate,
         [Status], HandoverNotes, ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@OwnerPersonId, @ProjectId, @StageId, @RiskIssueId, TRIM(@Title), @Description, @AssignedOwner,
         @TargetDate, @Status, @HandoverNotes, ISNULL(@ExportUid, NEWID()), @Now, @ActorUserId);

    DECLARE @FollowOnActionId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.FollowOnAction',
            CAST(@FollowOnActionId AS NVARCHAR(64)),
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
