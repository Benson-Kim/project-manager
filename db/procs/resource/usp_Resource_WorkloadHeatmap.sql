-- usp_Resource_WorkloadHeatmap — each person's week: what they can give, what is asked of them,
-- and what they logged (ADR-0083, ADR-0090).
-- Who appears: with @ProjectId, the people of that project (the actor needs Viewer on it);
--   without, the people who share a project the actor can open, and the actor. An actor with an
--   external membership sees only itself, and of its own work and logged hours only what
--   usp_Assignment_ListForMe would list: projects it can open, registers it may read, items it
--   may see (ufn_Visibility_CanSee).
-- CapacityHours: DefaultWeeklyHours spread over the working days of the workweek (the project's
--   WorkweekMask, Monday to Friday without a project), less statutory holidays and the person's
--   own days away, counting only the days inside @From..@To.
-- DemandHours: the person's share of open assigned work due that week. UnestimatedCount: open
--   work due that week with no effort. ActualHours: hours logged on activities assigned to them.
-- Band: 'under' below 70 %, 'ok' 70-95 %, 'full' 95-105 %, 'over' above 105 %, 'conflict' when
--   there is demand and no capacity.
-- Set 1: PersonId, DisplayName, WeekStart (Monday), CapacityHours, DemandHours, ActualHours,
--   UnestimatedCount, Band. Hours and counts cover all of a person's projects, with or without
--   @ProjectId. Set 2: PersonId, WeekStart, ProjectId, ProjectName, DemandHours, ProjectCount.
--   One row per project with work due that week, estimated or not (DemandHours NULL when nothing
--   is estimated). Work on projects the actor cannot open is summed into one row with ProjectId
--   and ProjectName NULL, ProjectCount saying how many such projects; work tied to no project the
--   actor has no level on is a second such row with ProjectCount 0. No id or name leaves either.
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

    -- Access is resolved once per project, not once for every membership of every person.
    CREATE TABLE #Member (PersonId INT NOT NULL PRIMARY KEY);
    IF @IsExternalActor = 0 AND @ProjectId IS NOT NULL
        INSERT INTO #Member (PersonId)
        SELECT DISTINCT PersonId FROM dbo.ufn_Person_Membership(NULL, @ProjectId);
    ELSE IF @IsExternalActor = 0
    BEGIN
        CREATE TABLE #Readable (ProjectId INT NOT NULL PRIMARY KEY);
        INSERT INTO #Readable (ProjectId)
        SELECT pr.ProjectId
        FROM app.Project AS pr
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, pr.ProjectId, 0) AS acc
        WHERE pr.IsDeleted = 0 AND acc.AccessLevel IS NOT NULL;

        INSERT INTO #Member (PersonId)
        SELECT DISTINCT m.PersonId
        FROM dbo.ufn_Person_Membership(NULL, NULL) AS m
        JOIN #Readable AS r ON r.ProjectId = m.ProjectId;
    END;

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
             WHEN @ProjectId IS NULL AND p.UserId = @ActorUserId THEN 1
             WHEN EXISTS (SELECT 1 FROM #Member AS m WHERE m.PersonId = p.PersonId) THEN 1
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

    -- Read once, not searched again for every person on every day.
    DECLARE @Away TABLE (
        PersonId INT  NOT NULL,
        [Date]   DATE NOT NULL,
        PRIMARY KEY (PersonId, [Date])
    );
    INSERT INTO @Away (PersonId, [Date])
    SELECT pp.PersonId, u.[Date]
    FROM app.NonWorkingDay AS u
    JOIN @People AS pp ON pp.PersonId = u.PersonId
    WHERE u.[Date] BETWEEN @From AND @To AND u.IsDeleted = 0 AND u.DayKind <> N'holiday'
    UNION
    SELECT pp.PersonId, u.[Date]
    FROM app.NonWorkingDay AS u
    JOIN app.Person AS p ON p.UserId = u.UserId
    JOIN @People AS pp ON pp.PersonId = p.PersonId
    WHERE u.[Date] BETWEEN @From AND @To AND u.IsDeleted = 0 AND u.DayKind <> N'holiday'
      AND u.PersonId IS NULL AND u.UserId IS NOT NULL;

    DECLARE @Grid TABLE (
        PersonId      INT           NOT NULL,
        WeekStart     DATE          NOT NULL,
        CapacityHours DECIMAL(9, 2) NOT NULL,
        PRIMARY KEY (PersonId, WeekStart)
    );
    INSERT INTO @Grid (PersonId, WeekStart, CapacityHours)
    SELECT pp.PersonId, d.WeekStart,
           CAST(SUM(CASE WHEN d.Countable = 1 AND away.PersonId IS NULL
                         THEN pp.HoursPerDay ELSE 0 END) AS DECIMAL(9, 2))
    FROM @People AS pp
    CROSS JOIN @Days AS d
    LEFT JOIN @Away AS away ON away.PersonId = pp.PersonId AND away.[Date] = d.[Date]
    GROUP BY pp.PersonId, d.WeekStart;

    CREATE TABLE #Demand (
        AssignmentId    INT           NOT NULL PRIMARY KEY,
        PersonId        INT           NOT NULL,
        DueDate         DATE          NULL,
        WeekStart       DATE          NULL,
        ProjectId       INT           NULL,
        HiddenProjectId INT           NULL,
        EffortHours     DECIMAL(9, 2) NULL,
        ReplacedById    INT           NULL
    );
    INSERT INTO #Demand (AssignmentId, PersonId, DueDate, ProjectId, HiddenProjectId, EffortHours, ReplacedById)
    SELECT a.AssignmentId, a.PersonId, a.DueDate,
           CASE WHEN acc.AccessLevel IS NOT NULL THEN a.ProjectId END,
           CASE WHEN acc.AccessLevel IS NULL THEN a.ProjectId END,
           a.EffortHours, a.ReplacedById
    FROM dbo.ufn_Assignment_Current() AS a
    JOIN @People AS pp ON pp.PersonId = a.PersonId
    LEFT JOIN app.Project AS pr ON pr.ProjectId = a.ProjectId
    OUTER APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 0) AS acc
    WHERE a.DueDate BETWEEN @From AND @To AND a.[Status] <> N'Done'
      AND (a.ProjectId IS NULL OR pr.IsDeleted = 0);

    -- A to-do dated outside the window, or not at all, still stands for its record.
    INSERT INTO #Demand (AssignmentId, PersonId, DueDate, ProjectId, HiddenProjectId, EffortHours)
    SELECT a.AssignmentId, a.PersonId, a.DueDate,
           CASE WHEN acc.AccessLevel IS NOT NULL THEN a.ProjectId END,
           CASE WHEN acc.AccessLevel IS NULL THEN a.ProjectId END,
           a.EffortHours
    FROM app.Assignment AS a
    LEFT JOIN app.Project AS pr ON pr.ProjectId = a.ProjectId
    OUTER APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 0) AS acc
    WHERE a.[Status] <> N'Done'
      AND (a.ProjectId IS NULL OR pr.IsDeleted = 0)
      AND EXISTS (SELECT 1 FROM #Demand AS src WHERE src.ReplacedById = a.AssignmentId)
      AND NOT EXISTS (SELECT 1 FROM #Demand AS have WHERE have.AssignmentId = a.AssignmentId);

    IF @IsExternalActor = 1
        DELETE x
        FROM #Demand AS x
        JOIN app.Assignment AS a ON a.AssignmentId = x.AssignmentId
        LEFT JOIN app.KeyDeliverable AS kd
               ON a.EntityName = N'app.KeyDeliverable' AND kd.KeyDeliverableId = a.EntityId
        LEFT JOIN app.RiskIssue AS ri
               ON a.EntityName = N'app.RiskIssue' AND ri.RiskIssueId = a.EntityId
        LEFT JOIN app.MeetingActionFollowUp AS fu
               ON a.EntityName = N'app.MeetingActionFollowUp' AND fu.MeetingActionFollowUpId = a.EntityId
        LEFT JOIN app.MeetingActionItem AS mai
               ON mai.MeetingActionItemId = CASE a.EntityName
                                                WHEN N'app.MeetingActionItem' THEN a.EntityId
                                                WHEN N'app.MeetingActionFollowUp' THEN fu.MeetingActionItemId
                                            END
        LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
        LEFT JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 1) AS acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, a.ProjectId,
            CASE a.EntityName
                WHEN N'app.KeyDeliverable' THEN N'key-deliverables'
                WHEN N'app.MeetingActionItem' THEN N'meetings'
                WHEN N'app.MeetingActionFollowUp' THEN N'meetings'
                WHEN N'app.BoardCard' THEN N'boards'
                WHEN N'app.ChecklistItem' THEN N'checklists'
                WHEN N'app.Requirement' THEN N'requirements'
                WHEN N'app.Decision' THEN N'decisions'
                WHEN N'app.RiskIssue' THEN N'risks-issues'
                WHEN N'app.TodoItem' THEN N'todo-items'
                WHEN N'app.DailyActivity' THEN N'daily-activities'
                WHEN N'app.ParkingLotItem' THEN N'parking-lot'
                WHEN N'app.QuestionAnswer' THEN N'questions-answers'
                WHEN N'app.FollowOnAction' THEN N'governance'
                WHEN N'app.Lesson' THEN N'governance'
            END) AS cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, a.ProjectId,
            COALESCE(kd.VisibilityScope, ri.VisibilityScope, m.VisibilityScope)) AS vis
        WHERE acc.AccessLevel IS NULL OR cr.CanRead = 0 OR vis.CanSee = 0;

    -- An undated to-do counts in its record's week, when the reader may read that record.
    UPDATE t SET DueDate = src.DueDate
    FROM #Demand AS t
    JOIN #Demand AS src ON src.ReplacedById = t.AssignmentId
    JOIN app.Assignment AS a ON a.AssignmentId = src.AssignmentId
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 1) AS acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, a.ProjectId,
        CASE a.EntityName
            WHEN N'app.BoardCard' THEN N'boards'
            WHEN N'app.ChecklistItem' THEN N'checklists'
            WHEN N'app.DailyActivity' THEN N'daily-activities'
        END) AS cr
    WHERE t.DueDate IS NULL AND src.DueDate IS NOT NULL AND acc.AccessLevel IS NOT NULL AND cr.CanRead = 1;

    DELETE src
    FROM #Demand AS src
    WHERE EXISTS (SELECT 1 FROM #Demand AS t WHERE t.AssignmentId = src.ReplacedById);

    DELETE #Demand WHERE DueDate IS NULL OR DueDate NOT BETWEEN @From AND @To;
    UPDATE x SET WeekStart = d.WeekStart FROM #Demand AS x JOIN @Days AS d ON d.[Date] = x.DueDate;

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
                 FROM #Demand AS x
                 WHERE x.PersonId = g.PersonId AND x.WeekStart = g.WeekStart) AS dm
    OUTER APPLY (SELECT SUM(da.TimeSpent) AS ActualHours
                 FROM app.DailyActivity AS da
                 JOIN @Days AS d ON d.[Date] = CAST(da.ActivityDate AS DATE)
                 WHERE da.AssignedToPersonId = g.PersonId AND da.IsDeleted = 0
                   AND d.WeekStart = g.WeekStart
                   AND (@IsExternalActor = 0
                        OR EXISTS (SELECT 1
                                   FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, da.ProjectId, 1) AS acc
                                   CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, da.ProjectId,
                                                                          N'daily-activities') AS cr
                                   WHERE acc.AccessLevel IS NOT NULL AND cr.CanRead = 1))) AS act
    ORDER BY pp.DisplayName, g.PersonId, g.WeekStart;

    SELECT x.PersonId,
           x.WeekStart,
           x.ProjectId,
           pr.ProjectName,
           CAST(SUM(x.EffortHours) AS DECIMAL(9, 2)) AS DemandHours,
           CASE WHEN x.ProjectId IS NULL THEN COUNT(DISTINCT x.HiddenProjectId) ELSE 1 END AS ProjectCount
    FROM #Demand AS x
    LEFT JOIN app.Project AS pr ON pr.ProjectId = x.ProjectId
    GROUP BY x.PersonId, x.WeekStart, x.ProjectId, pr.ProjectName,
             CASE WHEN x.HiddenProjectId IS NULL THEN 0 ELSE 1 END
    ORDER BY x.PersonId, x.WeekStart, CASE WHEN x.ProjectId IS NULL THEN 1 ELSE 0 END, pr.ProjectName;
END;
GO
