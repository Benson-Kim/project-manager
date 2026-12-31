-- usp_Whiteboard_GetById — one whiteboard with its drawing (migration 086).
-- Row-level access: the space comes from the row and must be accessible at Viewer; a row with no
--   project is in the shared space (migration 109), so the row's own existence is what says it was
--   found. A deleted whiteboard and a missing one answer alike.
--   MakerMayDelete tells the page what usp_Whiteboard_Delete will let the maker do.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_GetById
    @WhiteboardId INT,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @Found BIT = 0;
    SELECT @Found = 1, @RowProjectId = ProjectId
    FROM app.Whiteboard
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'whiteboard:read', @AllowProjectless = 1;

    SELECT WhiteboardId, ProjectId, Name, BoardJson, CAST(RowVer AS BIGINT) AS RowVer,
           maker.Allowed AS MakerMayDelete
    FROM app.Whiteboard
    CROSS APPLY dbo.ufn_Whiteboard_MakerMayDelete(ProjectId, CreatedBy, @ActorUserId) AS maker
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
END;
GO
