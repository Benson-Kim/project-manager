-- usp_ProjectCalendarFeed_List — the actor's own live calendar subscription links (ADR-0091), newest
-- first; with @ProjectId, only that project's. Never the stored hash: the link's secret was shown
-- once, when it was made. A link to a deleted project is not listed.
-- Access: own links only; an inactive user gets 403. Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectCalendarFeed_List
    @ActorUserId INT,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT t.CalendarFeedTokenId,
           t.ProjectId,
           p.ProjectName,
           t.Label,
           t.CreatedAtUtc,
           t.LastUsedAtUtc
    FROM app.ProjectCalendarFeedToken AS t
    JOIN app.Project AS p ON p.ProjectId = t.ProjectId AND p.IsDeleted = 0
    WHERE t.UserId = @ActorUserId
      AND t.RevokedAtUtc IS NULL
      AND (@ProjectId IS NULL OR t.ProjectId = @ProjectId)
    ORDER BY t.CreatedAtUtc DESC, t.CalendarFeedTokenId DESC;
END;
GO
