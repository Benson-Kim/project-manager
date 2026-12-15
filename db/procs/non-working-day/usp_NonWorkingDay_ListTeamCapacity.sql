-- usp_NonWorkingDay_ListTeamCapacity — who is away on which day, for the team calendar and the
-- capacity view (ADR-0090). Several people away on one date is ordinary, and every one of them
-- is listed.
-- Privacy: a teammate's day reads only 'Unavailable'. Whether it is a vacation or a day off, its
--   note and its icon are that person's own and never leave usp_NonWorkingDay_List.
-- Who appears: with @ProjectId, the people of that project (the actor needs Viewer on it);
--   without, the people who share a live project the actor can open, and the actor.
-- Statutory holidays come once per date with PersonId and DisplayName NULL, Kind 'Holiday'.
-- Result: PersonId, DisplayName, [Date], Kind ('Holiday' | 'Unavailable'). Read only.
-- THROW 50004 for a window outside 1..1100 days.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NonWorkingDay_ListTeamCapacity
    @ActorUserId INT,
    @ProjectId   INT = NULL,
    @From        DATE,
    @To          DATE
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @From IS NULL OR @To IS NULL OR @To < @From OR DATEDIFF(DAY, @From, @To) + 1 > 1100
        THROW 50004, N'VALIDATION:Choose a window of 1 to 1100 days', 1;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @AllowProjectless = 0;

    DECLARE @Team TABLE (PersonId INT NOT NULL PRIMARY KEY, DisplayName NVARCHAR(200) NOT NULL);
    INSERT INTO @Team (PersonId, DisplayName)
    SELECT p.PersonId, p.DisplayName
    FROM app.Person AS p
    WHERE p.IsDeleted = 0
      AND (CASE
             WHEN @ProjectId IS NOT NULL THEN
                  CASE WHEN EXISTS (SELECT 1 FROM dbo.ufn_Person_Membership(p.PersonId, @ProjectId)) THEN 1 ELSE 0 END
             WHEN p.UserId = @ActorUserId THEN 1
             WHEN EXISTS (SELECT 1
                          FROM dbo.ufn_Person_Membership(p.PersonId, NULL) AS m
                          CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.ProjectId, 0) AS a
                          WHERE a.AccessLevel IS NOT NULL) THEN 1
             ELSE 0
           END) = 1;

    SELECT CAST(NULL AS INT) AS PersonId,
           CAST(NULL AS NVARCHAR(200)) AS DisplayName,
           d.[Date],
           CAST(N'Holiday' AS NVARCHAR(20)) AS Kind
    FROM app.NonWorkingDay AS d
    WHERE d.IsDeleted = 0 AND d.DayKind = N'holiday'
      AND d.[Date] BETWEEN @From AND @To
    UNION ALL
    SELECT DISTINCT t.PersonId,
           t.DisplayName,
           d.[Date],
           CAST(N'Unavailable' AS NVARCHAR(20))
    FROM app.NonWorkingDay AS d
    LEFT JOIN app.Person AS own ON d.PersonId IS NULL AND own.UserId = d.UserId AND own.IsDeleted = 0
    JOIN @Team AS t ON t.PersonId = COALESCE(d.PersonId, own.PersonId)
    WHERE d.IsDeleted = 0 AND d.DayKind <> N'holiday'
      AND d.[Date] BETWEEN @From AND @To
    ORDER BY [Date], PersonId, DisplayName;
END;
GO
