-- usp_Resource_WorkloadHeatmap — each person's week: what they can give, what is asked of them,
-- and what they logged (ADR-0083, ADR-0090).
-- Who appears: with @ProjectId, the people of that project (the actor needs Viewer on it);
--   without, the people who share a project the actor can open, and the actor. An actor with an
--   external membership sees only itself.
-- CapacityHours: DefaultWeeklyHours spread over the working days of the workweek (the project's
--   WorkweekMask, Monday to Friday without a project), less statutory holidays and the person's
--   own days away, counting only the days inside @From..@To.
-- DemandHours: the person's share of open assigned work due that week. UnestimatedCount: open
--   work due that week with no effort. ActualHours: hours logged on activities assigned to them.
-- Band: 'under' below 70 %, 'ok' 70-95 %, 'full' 95-105 %, 'over' above 105 %, 'conflict' when
--   there is demand and no capacity.
-- Set 1: PersonId, DisplayName, WeekStart (Monday), CapacityHours, DemandHours, ActualHours,
--   UnestimatedCount, Band. Set 2: PersonId, WeekStart, ProjectId, ProjectName, DemandHours per
--   project; demand on projects the actor cannot open is summed into one row whose ProjectId and
--   ProjectName are NULL ("other commitments"), so its hours count without naming the project.
-- Read only. THROW 50004 for a window outside 1..371 days.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Resource_WorkloadHeatmap
    @ActorUserId INT,
    @From        DATE,
    @To          DATE,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @From IS NULL OR @To IS NULL OR @To < @From OR DATEDIFF(DAY, @From, @To) + 1 > 371
        THROW 50004, N'VALIDATION:Choose a window of 1 to 371 days', 1;

    DECLARE @Mask TINYINT = 62;
    IF @ProjectId IS NOT NULL
    BEGIN
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @AllowProjectless = 0;
        SELECT @Mask = WorkweekMask FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    END;

    DECLARE @WorkdaysPerWeek INT =
        (SELECT COUNT(*) FROM (VALUES (0), (1), (2), (3), (4), (5), (6)) AS w (d)
         WHERE (@Mask & POWER(2, w.d)) <> 0);

    DECLARE @IsExternalActor BIT =
        CASE WHEN @ActorRole <> N'Admin'
                  AND EXISTS (SELECT 1 FROM app.ProjectAssignee
                              WHERE UserId = @ActorUserId AND IsDeleted = 0 AND IsExternal = 1)
             THEN 1 ELSE 0 END;

    DECLARE @People TABLE (
        PersonId    INT           NOT NULL PRIMARY KEY,
        DisplayName NVARCHAR(200) NOT NULL,
        HoursPerDay DECIMAL(9, 4) NOT NULL
    );
    INSERT INTO @People (PersonId, DisplayName, HoursPerDay)
    SELECT p.PersonId, p.DisplayName,
           CASE WHEN @WorkdaysPerWeek = 0 THEN 0 ELSE p.DefaultWeeklyHours / @WorkdaysPerWeek END
    FROM app.Person AS p
    WHERE p.IsDeleted = 0 AND p.IsActive = 1
      AND (CASE
             WHEN @IsExternalActor = 1 THEN CASE WHEN p.UserId = @ActorUserId THEN 1 ELSE 0 END
             WHEN @ProjectId IS NOT NULL THEN
                  CASE WHEN EXISTS (SELECT 1 FROM dbo.ufn_Person_Membership(p.PersonId, @ProjectId)) THEN 1 ELSE 0 END
             WHEN p.UserId = @ActorUserId THEN 1
             WHEN EXISTS (SELECT 1
                          FROM dbo.ufn_Person_Membership(p.PersonId, NULL) AS m
                          CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.ProjectId, 0) AS acc
                          WHERE acc.AccessLevel IS NOT NULL) THEN 1
             ELSE 0
           END) = 1;

    DECLARE @Days TABLE (
        [Date]    DATE NOT NULL PRIMARY KEY,
        WeekStart DATE NOT NULL,
        Countable BIT  NOT NULL
    );
    WITH digits AS (SELECT d FROM (VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9)) AS v (d)),
    n AS (SELECT a.d * 100 + b.d * 10 + c.d AS i FROM digits AS a CROSS JOIN digits AS b CROSS JOIN digits AS c)
    INSERT INTO @Days ([Date], WeekStart, Countable)
    SELECT x.[Date],
           DATEADD(DAY, -(DATEDIFF(DAY, '19000101', x.[Date]) % 7), x.[Date]),
           CASE WHEN (@Mask & POWER(2, DATEDIFF(DAY, '19000107', x.[Date]) % 7)) <> 0
                     AND NOT EXISTS (SELECT 1 FROM app.NonWorkingDay AS h
                                     WHERE h.[Date] = x.[Date] AND h.IsDeleted = 0 AND h.DayKind = N'holiday')
                THEN 1 ELSE 0 END
    FROM n
    CROSS APPLY (SELECT DATEADD(DAY, n.i, @From) AS [Date]) AS x
    WHERE n.i <= DATEDIFF(DAY, @From, @To);

    DECLARE @Grid TABLE (
        PersonId      INT           NOT NULL,
        WeekStart     DATE          NOT NULL,
        CapacityHours DECIMAL(9, 2) NOT NULL,
        PRIMARY KEY (PersonId, WeekStart)
    );
    INSERT INTO @Grid (PersonId, WeekStart, CapacityHours)
    SELECT pp.PersonId, d.WeekStart,
           CAST(SUM(CASE WHEN d.Countable = 1 AND away.IsAway IS NULL
                         THEN pp.HoursPerDay ELSE 0 END) AS DECIMAL(9, 2))
    FROM @People AS pp
    CROSS JOIN @Days AS d
    OUTER APPLY (SELECT TOP (1) 1 AS IsAway
                 FROM app.NonWorkingDay AS u
                 WHERE u.[Date] = d.[Date] AND u.IsDeleted = 0 AND u.DayKind <> N'holiday'
                   AND (u.PersonId = pp.PersonId
                        OR (u.PersonId IS NULL AND u.UserId IS NOT NULL
                            AND u.UserId = (SELECT p.UserId FROM app.Person AS p
                                            WHERE p.PersonId = pp.PersonId)))) AS away
    GROUP BY pp.PersonId, d.WeekStart;

    DECLARE @Demand TABLE (
        PersonId    INT           NOT NULL,
        WeekStart   DATE          NOT NULL,
        ProjectId   INT           NULL,
        EffortHours DECIMAL(9, 2) NULL
    );
    INSERT INTO @Demand (PersonId, WeekStart, ProjectId, EffortHours)
    SELECT a.PersonId, d.WeekStart,
           CASE WHEN acc.AccessLevel IS NOT NULL THEN a.ProjectId END,
           a.EffortHours
    FROM app.Assignment AS a
    JOIN @People AS pp ON pp.PersonId = a.PersonId
    JOIN @Days AS d ON d.[Date] = a.DueDate
    LEFT JOIN app.Project AS pr ON pr.ProjectId = a.ProjectId
    OUTER APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 0) AS acc
    WHERE a.IsDeleted = 0 AND a.[Status] <> N'Done'
      AND (a.ProjectId IS NULL OR pr.IsDeleted = 0);

    SELECT g.PersonId,
           pp.DisplayName,
           g.WeekStart,
           g.CapacityHours,
           CAST(ISNULL(dm.DemandHours, 0) AS DECIMAL(9, 2)) AS DemandHours,
           CAST(ISNULL(act.ActualHours, 0) AS DECIMAL(9, 2)) AS ActualHours,
           ISNULL(dm.UnestimatedCount, 0) AS UnestimatedCount,
           CAST(CASE WHEN g.CapacityHours <= 0 AND ISNULL(dm.DemandHours, 0) > 0 THEN 'conflict'
                     WHEN g.CapacityHours <= 0 THEN 'under'
                     WHEN ISNULL(dm.DemandHours, 0) / g.CapacityHours < 0.70 THEN 'under'
                     WHEN ISNULL(dm.DemandHours, 0) / g.CapacityHours < 0.95 THEN 'ok'
                     WHEN ISNULL(dm.DemandHours, 0) / g.CapacityHours <= 1.05 THEN 'full'
                     ELSE 'over' END AS VARCHAR(10)) AS Band
    FROM @Grid AS g
    JOIN @People AS pp ON pp.PersonId = g.PersonId
    OUTER APPLY (SELECT SUM(x.EffortHours) AS DemandHours,
                        SUM(CASE WHEN x.EffortHours IS NULL THEN 1 ELSE 0 END) AS UnestimatedCount
                 FROM @Demand AS x
                 WHERE x.PersonId = g.PersonId AND x.WeekStart = g.WeekStart) AS dm
    OUTER APPLY (SELECT SUM(da.TimeSpent) AS ActualHours
                 FROM app.DailyActivity AS da
                 JOIN @Days AS d ON d.[Date] = CAST(da.ActivityDate AS DATE)
                 WHERE da.AssignedToPersonId = g.PersonId AND da.IsDeleted = 0
                   AND d.WeekStart = g.WeekStart) AS act
    ORDER BY pp.DisplayName, g.PersonId, g.WeekStart;

    SELECT x.PersonId,
           x.WeekStart,
           x.ProjectId,
           pr.ProjectName,
           CAST(SUM(x.EffortHours) AS DECIMAL(9, 2)) AS DemandHours
    FROM @Demand AS x
    LEFT JOIN app.Project AS pr ON pr.ProjectId = x.ProjectId
    GROUP BY x.PersonId, x.WeekStart, x.ProjectId, pr.ProjectName
    HAVING SUM(x.EffortHours) > 0
    ORDER BY x.PersonId, x.WeekStart, CASE WHEN x.ProjectId IS NULL THEN 1 ELSE 0 END, pr.ProjectName;
END;
GO
