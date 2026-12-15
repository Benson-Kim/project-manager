-- usp_KeyDeliverable_CanAddFile — the pre-flight check before an upload to a work-breakdown item: the
-- owner is live and the actor may attach to it. Answers the project the file would count against
-- and the bytes it already holds, so the upload handler can refuse an oversize file before
-- writing it.
-- Access: Manager + 'key-deliverables:update' (read: Viewer + 'key-deliverables:read'). Shaped like usp_DailyActivity_CanAddFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_CanAddFile
    @KeyDeliverableId INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = KeyDeliverableId
    FROM app.KeyDeliverable WITH (UPDLOCK, HOLDLOCK)
    WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Deliverable not found', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId);

    EXEC dbo.usp_KeyDeliverable_AssertAccess
         @KeyDeliverableId = @KeyDeliverableId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:update';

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
