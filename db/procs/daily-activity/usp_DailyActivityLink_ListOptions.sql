-- usp_DailyActivityLink_ListOptions - what an activity's time can be logged against in one project,
-- for the activity sheet's pickers:
--   1. live WBS items, "<WBS code> <name>", in WBS order, with their planned hours; none when
--      'key-deliverables' is denied, and only the items the actor can see (ufn_Visibility_CanSee)
--   2. live cards of the project's live boards, "<board>: <title>"; none when 'boards' is denied
--   3. live lines of the project's live financials, "<financial>: <description>"; none when
--      'financials' is denied
-- Access: Viewer with 'daily-activities:read' on the project (NOT_FOUND 50001, FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityLink_ListOptions
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'daily-activities:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT k.KeyDeliverableId,
           LEFT(LTRIM(RTRIM(w.WbsCode + N' ' + ISNULL(LTRIM(RTRIM(k.KeyRequirement)), N''))), 300) AS Label,
           k.PlannedHours
    FROM app.KeyDeliverable AS k
    JOIN dbo.ufn_KeyDeliverable_WbsCode(@ProjectId) AS w ON w.KeyDeliverableId = k.KeyDeliverableId
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) AS v
    WHERE k.ProjectId = @ProjectId AND k.IsDeleted = 0 AND cr.CanRead = 1 AND v.CanSee = 1
    ORDER BY w.WbsKey, k.KeyDeliverableId;

    SELECT c.BoardCardId,
           LEFT(b.[Name] + N': ' + ISNULL(NULLIF(LTRIM(RTRIM(c.Title)), N''), N'#' + CAST(c.BoardCardId AS NVARCHAR(12))), 300) AS Label
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'boards') AS cr
    WHERE b.ProjectId = @ProjectId AND b.IsDeleted = 0 AND c.IsDeleted = 0 AND cr.CanRead = 1
    ORDER BY b.[Name], b.BoardId, c.SortKey, c.BoardCardId;

    SELECT l.FinancialLineId,
           LEFT(ISNULL(NULLIF(LTRIM(RTRIM(f.Title)), N''), N'#' + CAST(f.FinancialId AS NVARCHAR(12))) + N': ' + l.[Description], 300) AS Label
    FROM app.FinancialLine AS l
    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials') AS cr
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0 AND l.IsDeleted = 0 AND cr.CanRead = 1
    ORDER BY f.Title, f.FinancialId, l.SortOrder, l.FinancialLineId;
END;
GO
