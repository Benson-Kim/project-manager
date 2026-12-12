-- usp_EditSession_Release — a tab closed its editor (ADR-0092): remove the actor's own presence row
-- for (@EntityName, @EntityId, @ClientId). Only ever the actor's own row: someone else's tab, or a
-- row that has already gone, is left alone and answers Released = 0. Needs no access check, since it
-- can only take away what the actor announced. Not audited: presence changes no record.
-- THROW 50003 FORBIDDEN_ROW (inactive user), 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EditSession_Release
    @ActorUserId INT,
    @EntityName  NVARCHAR(50),
    @EntityId    INT,
    @ClientId    UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @EntityName IS NULL OR @EntityId IS NULL OR @ClientId IS NULL
        THROW 50004, N'VALIDATION:Say which record and which tab', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DELETE FROM app.EditSession
    WHERE EntityName = @EntityName AND EntityId = @EntityId
      AND UserId = @ActorUserId AND ClientId = @ClientId;
    DECLARE @Removed INT = @@ROWCOUNT;

    SELECT CAST(IIF(@Removed > 0, 1, 0) AS BIT) AS Released;
END;
GO
