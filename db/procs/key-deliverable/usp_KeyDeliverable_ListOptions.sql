-- usp_KeyDeliverable_ListOptions — minimal deliverable fields needed by option pickers across
-- requirements, risks-issues, meetings, responsibility, boards and governance reports (id, parent,
-- sort order, title only — avoids loading assignees, requirements, dependencies and notes).
-- Row-level access: Viewer with key-deliverables:read and visibility on the project.
-- Entity app.KeyDeliverable. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_ListOptions
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read';

    SELECT kd.KeyDeliverableId,
           kd.ParentKeyDeliverableId,
           kd.SortOrder,
           kd.[KeyRequirement]
    FROM app.KeyDeliverable AS kd
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope) AS vis
    WHERE kd.ProjectId = @ProjectId
      AND kd.IsDeleted = 0
      AND vis.CanSee = 1
    ORDER BY kd.ParentKeyDeliverableId, kd.SortOrder, kd.KeyDeliverableId;
END;
GO
