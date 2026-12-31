-- ufn_Whiteboard_MakerMayDelete — whether the actor may delete a whiteboard as its maker: only one
-- with no project, and only the person who made it. They still need edit access to the shared space.
-- Read by dbo.usp_Whiteboard_Delete (the gate) and dbo.usp_Whiteboard_GetById (what the page
-- offers), so the two cannot disagree. Both pass the stored row's ProjectId and CreatedBy.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Whiteboard_MakerMayDelete
(
    @ProjectId   INT,
    @CreatedBy   INT,
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    SELECT Allowed = CAST(CASE WHEN @ProjectId IS NULL AND @CreatedBy = @ActorUserId THEN 1 ELSE 0 END AS BIT);
GO
