-- usp_ProjectFieldLabel_List — the renamed project fields. The names belong to the
--   installation, not to a project, so any signed-in account reads them.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectFieldLabel_List
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT FieldKey, Label, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.ProjectFieldLabel;
END;
GO
