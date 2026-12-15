-- usp_MinutesPrintTemplate_List — the minutes print templates the actor may use (ADR-0092): their
-- own personal templates and the shared templates of projects they can read
-- (dbo.ufn_MinutesPrintTemplate_Visible). With @ProjectId, only that project's shared templates are
-- listed beside the personal ones, and the actor must be able to read that project's meetings.
-- Personal first, then by project and name. Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_MinutesPrintTemplate_List
    @ActorUserId INT,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'meetings:read', @AllowProjectless = 0;

    SELECT v.MinutesPrintTemplateId,
           v.Name,
           v.OwnerUserId,
           v.ProjectId,
           v.ProjectName,
           v.LayoutJson,
           v.IsDefault,
           v.CanEdit,
           v.UpdatedAtUtc,
           v.RowVer
    FROM dbo.ufn_MinutesPrintTemplate_Visible(@ActorRole, @ActorUserId) AS v
    WHERE @ProjectId IS NULL OR v.ProjectId IS NULL OR v.ProjectId = @ProjectId
    ORDER BY CASE WHEN v.ProjectId IS NULL THEN 0 ELSE 1 END, v.ProjectName, v.Name, v.MinutesPrintTemplateId;
END;
GO
