-- usp_Person_GetById — one person, as dbo.ufn_Person_Directory lets this actor see them.
-- THROW 50001 NOT_FOUND when the person is gone or outside what the actor may see, so an id
-- reveals nothing.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_GetById
    @ActorUserId INT,
    @PersonId    INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d
                   WHERE d.PersonId = @PersonId)
        THROW 50001, N'NOT_FOUND:Person not found', 1;

    SELECT d.PersonId, d.DisplayName, d.Email, d.UserId, d.IsActive, d.IsExternal, d.RoleTitle,
           d.Department, d.DefaultWeeklyHours, d.DefaultHourlyRate, d.RowVer
    FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d
    WHERE d.PersonId = @PersonId;
END;
GO
