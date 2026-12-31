-- ufn_KeyDeliverable_ProgressFor — percent done of every live item of a project that the actor may
-- see, 0 to 100, unrounded, by the rules of itemProgress in src/modules/key-deliverables/schemas/wbs.ts, which must give the
-- same answer:
--   An item without sub-items is its stated PercentComplete, else the progress of its allocated
--   requirements, else its status (Completed 100, In Progress 50, On Hold and Blocked 20, else 0).
--   Requirements nest under an allocated parent requirement; a leaf of that tree is 100 or 0 by its
--   met tick, a parent the weighted mean of its children, the item the weighted mean of the tops,
--   each weighed by its estimate in days or, with none, its children's estimates summed.
--   A need (BR, SR) has no met tick of its own: it reads its children, and takes no part when
--   nothing under it can be met (canBeMet in the requirements module).
--   An item with sub-items is the weighted mean of its sub-items that are not Cancelled, weighed
--   by the project's ProgressRollupMode: working days spanned (Duration), planned hours (Effort),
--   budget (Budget), each summed up the tree for a parent, or 1 (Equal). A Cancelled sub-item adds
--   nothing to its parent's weight either, unless they all are. A parent whose sub-items
--   are all cancelled reads its own requirements, else its status. Its own PercentComplete is not
--   read: internal.usp_KeyDeliverable_RollUp writes this function's answer there.
--   A weighted mean gives a missing weight the mean of the present ones (1 when none is present)
--   and is the plain mean when the weights add up to nothing.
-- What the actor may not see takes no part, as on their own project page: Internal items for an
--   external member (ufn_Visibility_CanSee), and for everyone when @SharedOnly = 1; requirements
--   when 'requirements' is denied. An item whose parent is left out stands at the top, and a
--   parent's span is its visible items' dates (ufn_KeyDeliverable_DatesFor). A parent's stored PercentComplete is made from all
--   its sub-items, so it is not read even when the actor sees none of them: that parent reads its
--   own requirements, else its status. Role Admin sees everything.
-- IsSummary marks the items with sub-items; ParentId, IsCancelled and Weight let a caller weigh the
--   top-level items into the whole plan's figure (planProgress in wbs.ts).
-- Membership and the 'key-deliverables' read are the caller's check.
-- Callers: dbo.ufn_KeyDeliverable_Progress, dbo.ufn_Project_HealthMetrics,
--   usp_KeyDeliverable_List and usp_KeyDeliverable_GetById. Procs only; the application never calls
--   it. Bounded: both trees stop at 50 levels.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_KeyDeliverable_ProgressFor
(
    @ProjectId   INT,
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @SharedOnly  BIT
)
RETURNS @Result TABLE (
    KeyDeliverableId INT   NOT NULL PRIMARY KEY,
    ParentId         INT   NULL,
    Progress         FLOAT NOT NULL,
    IsSummary        BIT   NOT NULL,
    IsCancelled      BIT   NOT NULL,
    Weight           FLOAT NULL
)
AS
BEGIN
    DECLARE @Mode VARCHAR(12), @WorkingDaysMode VARCHAR(12), @Mask TINYINT;
    SELECT @Mode = ProgressRollupMode, @WorkingDaysMode = WorkingDaysMode, @Mask = WorkweekMask
    FROM app.Project
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Mode IS NULL
        RETURN;

    DECLARE @Item TABLE (
        KeyDeliverableId INT            NOT NULL PRIMARY KEY,
        ParentId         INT            NULL INDEX IX_Item_Parent,
        Depth            INT            NOT NULL,
        IsSummary        BIT            NOT NULL DEFAULT 0,
        IsCancelled      BIT            NOT NULL,
        Stated           FLOAT          NULL,
        StatusProgress   FLOAT          NOT NULL,
        RequirementsProgress FLOAT      NULL,
        StartDate        DATE           NULL,
        Deadline         DATE           NULL,
        LeafStart        DATE           NULL,
        LeafEnd          DATE           NULL,
        Hours            DECIMAL(19, 2) NULL,
        Budget           DECIMAL(19, 2) NULL,
        Weight           FLOAT          NULL,
        Progress         FLOAT          NULL
    );

    WITH live AS (
        SELECT k.KeyDeliverableId, k.ParentKeyDeliverableId
        FROM app.KeyDeliverable AS k
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) AS v
        WHERE k.ProjectId = @ProjectId AND k.IsDeleted = 0
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR k.VisibilityScope <> 'Internal')
    ),
    tree AS (
        SELECT l.KeyDeliverableId, CAST(NULL AS INT) AS ParentId, 0 AS Depth
        FROM live AS l
        WHERE l.ParentKeyDeliverableId IS NULL
           OR NOT EXISTS (SELECT 1 FROM live AS p WHERE p.KeyDeliverableId = l.ParentKeyDeliverableId)
        UNION ALL
        SELECT c.KeyDeliverableId, t.KeyDeliverableId, t.Depth + 1
        FROM tree AS t
        JOIN live AS c ON c.ParentKeyDeliverableId = t.KeyDeliverableId
        WHERE t.Depth < 50
    )
    INSERT INTO @Item (KeyDeliverableId, ParentId, Depth, IsCancelled, Stated, StatusProgress,
                       StartDate, Deadline, Hours, Budget)
    SELECT t.KeyDeliverableId, t.ParentId, t.Depth,
           CASE WHEN kd.[Status] = N'Cancelled' THEN 1 ELSE 0 END,
           CAST(kd.PercentComplete AS FLOAT),
           CASE kd.[Status] WHEN N'Completed' THEN 100e0 WHEN N'In Progress' THEN 50e0
                            WHEN N'On Hold' THEN 20e0 WHEN N'Blocked' THEN 20e0 ELSE 0e0 END,
           CAST(kd.StartDate AS DATE), CAST(kd.[Deadline] AS DATE),
           kd.PlannedHours, kd.Budget
    FROM tree AS t
    JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = t.KeyDeliverableId;
    IF @@ROWCOUNT = 0
        RETURN;

    -- Every live sub-item counts here, seen or not: the parent's stored percent is made from them.
    UPDATE i SET Stated = NULL
    FROM @Item AS i
    JOIN app.KeyDeliverable AS ch ON ch.ParentKeyDeliverableId = i.KeyDeliverableId AND ch.IsDeleted = 0;

    IF @SharedOnly = 1
       OR EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, 'Internal')
                  WHERE CanSee = 0)
        UPDATE i SET StartDate = CAST(s.StartDate AS DATE), Deadline = CAST(s.Deadline AS DATE)
        FROM @Item AS i
        CROSS APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, @ProjectId,
                        i.KeyDeliverableId, i.StartDate, i.Deadline, @SharedOnly) AS s;

    UPDATE i SET IsSummary = 1
    FROM @Item AS i
    WHERE EXISTS (SELECT 1 FROM @Item AS c WHERE c.ParentId = i.KeyDeliverableId);

    DECLARE @Level INT;

    -- Requirements: the allocated set of each item, read as a tree.
    DECLARE @Req TABLE (
        KeyDeliverableId INT   NOT NULL,
        RequirementId    INT   NOT NULL,
        ParentId         INT   NULL,
        CanBeMet         BIT   NOT NULL,
        IsMet            BIT   NOT NULL,
        Estimate         FLOAT NULL,
        Depth            INT   NOT NULL DEFAULT -1,
        Done             FLOAT NULL,
        Rolled           FLOAT NULL,
        PRIMARY KEY (KeyDeliverableId, RequirementId)
    );
    INSERT INTO @Req (KeyDeliverableId, RequirementId, ParentId, CanBeMet, IsMet, Estimate)
    SELECT DISTINCT d.KeyDeliverableId, r.RequirementId, r.ParentRequirementId,
           CASE WHEN r.RequirementType IN ('BR', 'SR') THEN 0 ELSE 1 END, r.IsMet,
           CAST(r.EstimateDays AS FLOAT)
    FROM app.RequirementDeliverable AS d
    JOIN app.Requirement AS r
        ON r.RequirementId = d.RequirementId AND r.IsDeleted = 0 AND d.LinkStatus <> 'Retired'
    JOIN @Item AS i ON i.KeyDeliverableId = d.KeyDeliverableId
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'requirements') AS cr
    WHERE cr.CanRead = 1;
    IF @@ROWCOUNT > 0
    BEGIN
        UPDATE r SET ParentId = NULL
        FROM @Req AS r
        WHERE r.ParentId IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM @Req AS p
                          WHERE p.KeyDeliverableId = r.KeyDeliverableId AND p.RequirementId = r.ParentId);

        ;WITH lvl AS (
            SELECT KeyDeliverableId, RequirementId, 0 AS Depth
            FROM @Req
            WHERE ParentId IS NULL
            UNION ALL
            SELECT c.KeyDeliverableId, c.RequirementId, l.Depth + 1
            FROM lvl AS l
            JOIN @Req AS c ON c.KeyDeliverableId = l.KeyDeliverableId AND c.ParentId = l.RequirementId
            WHERE l.Depth < 50
        )
        UPDATE r SET Depth = l.Depth
        FROM @Req AS r
        JOIN lvl AS l ON l.KeyDeliverableId = r.KeyDeliverableId AND l.RequirementId = r.RequirementId;

        -- A requirement on a loop of parents is no top and under none: it counts nowhere.
        DELETE FROM @Req WHERE Depth < 0;

        SET @Level = ISNULL((SELECT MAX(Depth) FROM @Req), -1);
        WHILE @Level >= 0
        BEGIN
            UPDATE r SET
                Done   = CASE WHEN k.KeyDeliverableId IS NOT NULL THEN k.Done
                              WHEN r.CanBeMet = 0 THEN NULL
                              WHEN r.IsMet = 1 THEN 100e0 ELSE 0e0 END,
                Rolled = ISNULL(r.Estimate, k.Rolled)
            FROM @Req AS r
            LEFT JOIN (
                SELECT x.KeyDeliverableId, x.ParentId,
                       CASE WHEN SUM(x.W) > 0 THEN SUM(x.Done * x.W) / SUM(x.W) ELSE AVG(x.Done) END AS Done,
                       SUM(x.Rolled) AS Rolled
                FROM (
                    SELECT c.KeyDeliverableId, c.ParentId, c.Done, c.Rolled,
                           ISNULL(c.Rolled, ISNULL(AVG(c.Rolled) OVER (PARTITION BY c.KeyDeliverableId, c.ParentId), 1e0)) AS W
                    FROM @Req AS c
                    WHERE c.Depth = @Level + 1 AND c.Done IS NOT NULL
                ) AS x
                GROUP BY x.KeyDeliverableId, x.ParentId
            ) AS k ON k.KeyDeliverableId = r.KeyDeliverableId AND k.ParentId = r.RequirementId
            WHERE r.Depth = @Level;
            SET @Level = @Level - 1;
        END;

        UPDATE i SET RequirementsProgress = k.Done
        FROM @Item AS i
        JOIN (
            SELECT x.KeyDeliverableId,
                   CASE WHEN SUM(x.W) > 0 THEN SUM(x.Done * x.W) / SUM(x.W) ELSE AVG(x.Done) END AS Done
            FROM (
                SELECT r.KeyDeliverableId, r.Done,
                       ISNULL(r.Rolled, ISNULL(AVG(r.Rolled) OVER (PARTITION BY r.KeyDeliverableId), 1e0)) AS W
                FROM @Req AS r
                WHERE r.Depth = 0 AND r.Done IS NOT NULL
            ) AS x
            GROUP BY x.KeyDeliverableId
        ) AS k ON k.KeyDeliverableId = i.KeyDeliverableId;
    END;

    -- Effort, budget and span roll up the tree for the weights, without the cancelled sub-items.
    UPDATE @Item SET LeafStart = StartDate, LeafEnd = Deadline WHERE IsSummary = 0;
    SET @Level = ISNULL((SELECT MAX(Depth) FROM @Item), -1);
    WHILE @Level >= 0
    BEGIN
        UPDATE i SET Hours = k.Hours, Budget = k.Budget,
                     LeafStart = k.LeafStart, LeafEnd = k.LeafEnd,
                     StartDate = ISNULL(k.LeafStart, i.StartDate),
                     Deadline = ISNULL(k.LeafEnd, i.Deadline)
        FROM @Item AS i
        JOIN (
            SELECT c.ParentId, SUM(c.Hours) AS Hours, SUM(c.Budget) AS Budget,
                   MIN(c.LeafStart) AS LeafStart, MAX(c.LeafEnd) AS LeafEnd
            FROM (SELECT ParentId, Hours, Budget, LeafStart, LeafEnd, IsCancelled,
                         MIN(CAST(IsCancelled AS INT)) OVER (PARTITION BY ParentId) AS AllCancelled
                  FROM @Item
                  WHERE Depth = @Level + 1) AS c
            WHERE c.IsCancelled = 0 OR c.AllCancelled = 1
            GROUP BY c.ParentId
        ) AS k ON k.ParentId = i.KeyDeliverableId
        WHERE i.Depth = @Level;
        SET @Level = @Level - 1;
    END;

    UPDATE @Item SET Weight =
        CASE @Mode
            WHEN 'Equal'  THEN 1e0
            WHEN 'Effort' THEN CAST(Hours AS FLOAT)
            WHEN 'Budget' THEN CAST(Budget AS FLOAT)
            ELSE CASE
                     WHEN StartDate IS NULL OR Deadline IS NULL THEN NULL
                     WHEN Deadline < StartDate THEN 0e0
                     -- The calendar function costs a call per item, and here has nothing to skip.
                     WHEN @WorkingDaysMode = 'Calendar'
                         THEN CAST(DATEDIFF(DAY, StartDate, Deadline) + 1 AS FLOAT)
                     ELSE CAST(dbo.ufn_WorkCalendar_DiffDays(@WorkingDaysMode, @Mask,
                                   DATEADD(DAY, -1, StartDate), Deadline) AS FLOAT)
                 END
        END;

    SET @Level = ISNULL((SELECT MAX(Depth) FROM @Item), -1);
    WHILE @Level >= 0
    BEGIN
        UPDATE i SET Progress =
            CASE
                WHEN i.IsSummary = 0 THEN COALESCE(i.Stated, i.RequirementsProgress, i.StatusProgress)
                WHEN k.ParentId IS NOT NULL THEN k.Progress
                ELSE COALESCE(i.RequirementsProgress, i.StatusProgress)
            END
        FROM @Item AS i
        LEFT JOIN (
            SELECT x.ParentId,
                   CASE WHEN SUM(x.W) > 0 THEN SUM(x.Progress * x.W) / SUM(x.W) ELSE AVG(x.Progress) END AS Progress
            FROM (
                SELECT c.ParentId, c.Progress,
                       ISNULL(c.Weight, ISNULL(AVG(c.Weight) OVER (PARTITION BY c.ParentId), 1e0)) AS W
                FROM @Item AS c
                WHERE c.Depth = @Level + 1 AND c.IsCancelled = 0
            ) AS x
            GROUP BY x.ParentId
        ) AS k ON k.ParentId = i.KeyDeliverableId
        WHERE i.Depth = @Level;
        SET @Level = @Level - 1;
    END;

    INSERT INTO @Result (KeyDeliverableId, ParentId, Progress, IsSummary, IsCancelled, Weight)
    SELECT KeyDeliverableId, ParentId, Progress, IsSummary, IsCancelled, Weight
    FROM @Item;

    RETURN;
END;
GO
