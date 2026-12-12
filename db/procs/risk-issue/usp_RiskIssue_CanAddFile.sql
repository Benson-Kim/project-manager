-- usp_RiskIssue_CanAddFile — the pre-flight check before an upload to a risk or issue: the
-- owner is live and the actor may attach to it. Answers the project the file would count against
-- and the bytes it already holds, so the upload handler can refuse an oversize file before
-- writing it.
-- Access: Contributor + 'risks-issues:update' (read: Viewer + 'risks-issues:read'). Shaped like usp_DailyActivity_CanAddFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_CanAddFile
    @RiskIssueId     INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = RiskIssueId
    FROM app.RiskIssue WITH (UPDLOCK, HOLDLOCK)
    WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Risk or issue not found', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId);

    EXEC dbo.usp_RiskIssue_AssertAccess
         @RiskIssueId = @RiskIssueId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'risks-issues:update';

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
