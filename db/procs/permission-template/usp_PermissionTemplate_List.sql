-- usp_PermissionTemplate_List — lists role presets (app.PermissionTemplate) for any active user
-- so project Managers can apply presets like Client, Executive Sponsor, Finance, External Vendor,
-- or Auditor in PermissionsDialog.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_PermissionTemplate_List
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT PermissionTemplateId,
           [Name],
           [Description],
           DefaultAccessLevel,
           DefaultIsExternal,
           OverridesJson,
           IsBuiltIn,
           SortOrder,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.PermissionTemplate
    WHERE IsDeleted = 0
    ORDER BY SortOrder ASC, [Name] ASC, PermissionTemplateId ASC;
END;
GO
