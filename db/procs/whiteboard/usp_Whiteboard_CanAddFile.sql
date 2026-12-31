-- usp_Whiteboard_CanAddFile — the upload handler's check before it reads any byte of a picture: the
-- actor must be allowed to change the whiteboard (Contributor + whiteboard:update; a whiteboard with
-- no project is in the shared space). Returns the ProjectId and the bytes its quota bucket holds.
-- usp_Whiteboard_AddFile checks both again.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_CanAddFile
    @WhiteboardId INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = ProjectId
    FROM app.Whiteboard WITH (UPDLOCK, HOLDLOCK)
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'whiteboard:update', @AllowProjectless = 1;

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
