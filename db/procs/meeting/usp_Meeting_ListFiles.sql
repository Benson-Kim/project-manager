-- usp_Meeting_ListFiles — the live attachments of a meeting, newest first.
-- Access: Contributor + 'meetings:update' (read: Viewer + 'meetings:read'). Shaped like usp_DailyActivity_ListFiles (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Meeting_ListFiles
    @MeetingId       INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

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
         @MinLevel = N'Viewer', @AllowProjectless = 0, @Permission = N'meetings:read';

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.MeetingFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE l.MeetingId = @MeetingId AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;
END;
GO
