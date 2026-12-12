-- usp_Decision_CanAddFile — the pre-flight check before an upload to a decision: the
-- owner is live and the actor may attach to it. Answers the project the file would count against
-- and the bytes it already holds, so the upload handler can refuse an oversize file before
-- writing it.
-- Access: Contributor + 'decisions:update' (read: Viewer + 'decisions:read'). Shaped like usp_DailyActivity_CanAddFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Decision_CanAddFile
    @DecisionId      INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = DecisionId
    FROM app.Decision WITH (UPDLOCK, HOLDLOCK)
    WHERE DecisionId = @DecisionId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Decision not found', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.Decision WHERE DecisionId = @DecisionId);

    EXEC dbo.usp_Decision_AssertAccess
         @DecisionId = @DecisionId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'decisions:update';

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
