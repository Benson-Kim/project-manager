-- usp_Requirement_ListFiles — the live attachments of a requirement, newest first.
-- Access: Contributor + 'requirements:update' (read: Viewer + 'requirements:read'). Shaped like usp_DailyActivity_ListFiles (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Requirement_ListFiles
    @RequirementId   INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Requirement_AssertAccess
         @RequirementId = @RequirementId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'requirements:read';

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.RequirementFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE l.RequirementId = @RequirementId AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;
END;
GO
