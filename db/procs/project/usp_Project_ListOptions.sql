-- usp_Project_ListOptions — lightweight project switcher & cross-project filter options: ProjectId,
-- ProjectName, and the actor's AccessLevel only (no narrative/detail columns, no paging loop).
-- Row-level access (ADR-0021): Admin sees every project; everyone else sees only their assigned projects.
-- Entity app.Project. Module: projects (#5).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_ListOptions
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT TOP (2000)
           ProjectId,
           [ProjectName],
           acc.AccessLevel AS ActorAccess
    FROM app.Project
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, Project.ProjectId, 0) acc
    WHERE IsDeleted = 0
      AND acc.AccessLevel IS NOT NULL
    ORDER BY [ProjectName] ASC, ProjectId ASC;
END;
GO
