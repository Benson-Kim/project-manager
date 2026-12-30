-- usp_Project_GetCreateRoom — HasRoom = 0 when the actor already holds as many live projects as they
-- may create (dbo.ufn_Project_CreateRoom). About the actor alone, so there is no project to check
-- access on. A hint for the page: usp_Project_Create decides again under its lock.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_GetCreateRoom
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT HasRoom FROM dbo.ufn_Project_CreateRoom(@ActorRole, @ActorUserId);
END;
GO
