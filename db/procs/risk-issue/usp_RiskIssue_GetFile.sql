-- usp_RiskIssue_GetFile — one live attachment of a risk or issue, with what the download handler
-- needs to stream it (Sha256, StoragePath). THROW 50001 NOT_FOUND.
-- Access: Contributor + 'risks-issues:update' (read: Viewer + 'risks-issues:read'). Shaped like usp_DailyActivity_GetFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RiskIssueId INT;
    SELECT @RiskIssueId = l.RiskIssueId
    FROM app.RiskIssueFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @RiskIssueId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    EXEC dbo.usp_RiskIssue_AssertAccess
         @RiskIssueId = @RiskIssueId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'risks-issues:read';

    SELECT FileAttachmentId,
           FileName,
           ContentType,
           SizeBytes,
           Sha256,
           StoragePath,
           StorageLocation
    FROM app.FileAttachment
    WHERE FileAttachmentId = @FileAttachmentId;
END;
GO
