-- usp_Meeting_CanAddFile — the pre-flight check before an upload to a meeting: the
-- owner is live and the actor may attach to it. Answers the project the file would count against
-- and the bytes it already holds, so the upload handler can refuse an oversize file before
-- writing it.
-- Access: Contributor + 'meetings:update' (read: Viewer + 'meetings:read'). Shaped like usp_DailyActivity_CanAddFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Meeting_CanAddFile
    @MeetingId       INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = MeetingId
    FROM app.Meeting WITH (UPDLOCK, HOLDLOCK)
    WHERE MeetingId = @MeetingId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.Meeting WHERE MeetingId = @MeetingId);

    DECLARE @AccessProjectId INT, @AccessScope VARCHAR(10);
    SELECT @AccessProjectId = x.ProjectId, @AccessScope = x.VisibilityScope
    FROM app.Meeting AS x
    JOIN app.Project AS p ON p.ProjectId = x.ProjectId AND p.IsDeleted = 0
    WHERE x.MeetingId = @MeetingId AND x.IsDeleted = 0;
    IF @AccessProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @AccessProjectId, @AccessScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @AccessProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @AllowProjectless = 0, @Permission = N'meetings:update';

    DECLARE @UsedBytes BIGINT =
        ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                WHERE IsDeleted = 0
                  AND ((@ProjectId IS NOT NULL AND ProjectId = @ProjectId)
                       OR (@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @ActorUserId))), 0);

    COMMIT;

    SELECT @ProjectId AS ProjectId,
           @UsedBytes AS UsedBytes;
END;
GO
