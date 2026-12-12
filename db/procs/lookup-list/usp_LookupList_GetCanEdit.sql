-- usp_LookupList_GetCanEdit — whether the actor may edit the dropdown lists, so a page offers
-- "Edit list…" only to those dbo.usp_LookupList_Set will let through (dbo.ufn_LookupList_CanEdit).
-- Module: lookup-lists (datasheet).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_LookupList_GetCanEdit
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SELECT CanEdit FROM dbo.ufn_LookupList_CanEdit(@ActorRole, @ActorUserId);
END;
GO
