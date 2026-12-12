-- usp_ProjectBaseline_List — a project's live baselines, newest first (migration 131): each with its
-- name, when and by whom it was captured, how many items it holds and the authorised financial
-- budget it recorded. The budget is NULL for an actor who may not read the project's financials.
-- Bounded: the newest 200.
-- Row-level access: Viewer + key-deliverables:read on the project (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass); NOT_FOUND when the project is gone.
-- Entity app.ProjectBaseline. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBaseline_List
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    DECLARE @CanReadFinancials BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials')), 0);

    SELECT TOP (200)
           b.ProjectBaselineId,
           b.ProjectId,
           b.Name,
           b.CapturedAtUtc,
           b.CapturedBy,
           NULLIF(LTRIM(RTRIM(u.DisplayName)), N'') AS CapturedByName,
           CASE WHEN @CanReadFinancials = 1 THEN b.AuthorisedFinancialBudget END AS AuthorisedFinancialBudget,
           (SELECT COUNT(*) FROM app.KeyDeliverableBaseline AS kb
            WHERE kb.ProjectBaselineId = b.ProjectBaselineId) AS ItemCount,
           CAST(b.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectBaseline AS b
    LEFT JOIN auth.[User] AS u ON u.UserId = b.CapturedBy
    WHERE b.ProjectId = @ProjectId AND b.IsDeleted = 0
    ORDER BY b.CapturedAtUtc DESC, b.ProjectBaselineId DESC;
END;
GO
