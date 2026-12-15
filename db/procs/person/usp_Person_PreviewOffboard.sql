-- usp_Person_PreviewOffboard — what a person still holds, per project and register, before they
-- leave (ADR-0083): the open rows of the assignment index. ProjectId and ProjectName are NULL for
-- work in the shared space. Admin only (THROW 50003); THROW 50001 when the person is gone.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_PreviewOffboard
    @ActorUserId INT,
    @PersonId    INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can offboard people', 1;

    IF NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Person not found', 1;

    SELECT a.ProjectId,
           p.ProjectName,
           a.EntityName,
           COUNT(*) AS OpenCount
    FROM app.Assignment AS a
    LEFT JOIN app.Project AS p ON p.ProjectId = a.ProjectId AND p.IsDeleted = 0
    WHERE a.PersonId = @PersonId AND a.IsDeleted = 0 AND a.[Status] <> N'Done'
      AND (a.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
    GROUP BY a.ProjectId, p.ProjectName, a.EntityName
    ORDER BY p.ProjectName, a.ProjectId, a.EntityName;
END;
GO
