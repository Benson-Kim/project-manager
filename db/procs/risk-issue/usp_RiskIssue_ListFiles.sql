-- usp_RiskIssue_ListFiles — the live attachments of a risk or issue, newest first.
-- Access: Contributor + 'risks-issues:update' (read: Viewer + 'risks-issues:read'). Shaped like usp_DailyActivity_ListFiles (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_ListFiles
    @RiskIssueId     INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_RiskIssue_AssertAccess
         @RiskIssueId = @RiskIssueId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'risks-issues:read';

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.RiskIssueFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE l.RiskIssueId = @RiskIssueId AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;
END;
GO
