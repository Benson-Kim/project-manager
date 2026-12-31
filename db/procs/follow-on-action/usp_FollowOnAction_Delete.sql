-- usp_FollowOnAction_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.FollowOnAction (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FollowOnAction_Delete
    @FollowOnActionId INT,
    @RowVer           BIGINT,
    @ActorUserId      INT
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
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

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

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT FollowOnActionId, [ProjectId], StageId, RiskIssueId, Title, AssignedOwner,
                TargetDate, [Status]
         FROM app.FollowOnAction WHERE FollowOnActionId = @FollowOnActionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.FollowOnAction SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.FollowOnAction
                       WHERE FollowOnActionId = @FollowOnActionId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Follow-on action not found', 1;
        THROW 50002, N'CONFLICT:Follow-on action was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.FollowOnAction',
            CAST(@FollowOnActionId AS NVARCHAR(64)), @Before);

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.FollowOnAction', @EntityId = @FollowOnActionId;

    COMMIT;
END;
GO
