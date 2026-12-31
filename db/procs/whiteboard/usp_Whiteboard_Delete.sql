-- usp_Whiteboard_Delete — soft-delete one whiteboard (migration 086).
-- Access: Manager + whiteboard:delete. The space comes from the row, and a row with no project is
--   in the shared space (migration 109), where its maker needs only Contributor
--   (ufn_Whiteboard_MakerMayDelete). A stale @RowVer answers 409, so a delete never discards a
--   save the deleter has not seen. Its pictures go with it, and come back if it
--   is restored (the recycle bin offers only a project's whiteboards).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_Delete
    @WhiteboardId INT,
    @RowVer        BIGINT,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @RowProjectId INT, @CreatedBy INT, @CurrentVer BIGINT, @OldName NVARCHAR(120);
    SELECT @Found = 1, @RowProjectId = ProjectId, @CreatedBy = CreatedBy,
           @CurrentVer = CAST(RowVer AS BIGINT), @OldName = Name
    FROM app.Whiteboard
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

    IF EXISTS (SELECT 1 FROM dbo.ufn_Whiteboard_MakerMayDelete(@RowProjectId, @CreatedBy, @ActorUserId)
               WHERE Allowed = 1)
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Contributor', @Permission = N'whiteboard:delete', @AllowProjectless = 1;
    ELSE
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Manager', @Permission = N'whiteboard:delete', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Whiteboard was modified by someone else', 1;

    BEGIN TRAN;

    UPDATE app.Whiteboard SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Whiteboard was modified by someone else', 1;

    EXEC dbo.usp_Whiteboard_SyncFiles @WhiteboardId = @WhiteboardId, @ActorUserId = @ActorUserId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @RowProjectId, N'Delete', N'app.Whiteboard', CAST(@WhiteboardId AS NVARCHAR(64)),
            NULLIF(LEFT(@OldName, 255), N''),
            (SELECT @OldName AS name FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT @RowProjectId AS ProjectId;
END;
GO
