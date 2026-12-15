-- usp_Whiteboard_List — a project's whiteboards, by name, without their drawings (migration 086).
-- @ProjectId NULL lists the shared space's whiteboards, the ones that belong to no project
--   (migration 109); the shared space is a space of its own, so a project's boards never show there.
-- Row-level access: the space must be accessible at Viewer. A space holds few whiteboards, so the
--   list is not paged.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_List
    @ProjectId   INT = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'whiteboard:read', @AllowProjectless = 1;

    SELECT WhiteboardId, Name, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Whiteboard
    WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0) AND IsDeleted = 0
    ORDER BY Name;
END;
GO
