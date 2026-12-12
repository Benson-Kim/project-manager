-- ufn_KeyDeliverable_Progress — percent done of every live item of a project, 0 to 100, unrounded,
-- by the rules of itemProgress in src/modules/key-deliverables/schemas/wbs.ts, which must give the
-- same answer:
--   An item without sub-items is its stated PercentComplete, else the progress of its allocated
--   requirements, else its status (Completed 100, In Progress 50, On Hold and Blocked 20, else 0).
--   Requirements nest under an allocated parent requirement; a leaf of that tree is 100 or 0 by its
--   met tick, a parent the weighted mean of its children, the item the weighted mean of the tops,
--   each weighed by its estimate in days or, with none, its children's estimates summed.
--   An item with sub-items is the weighted mean of its sub-items that are not Cancelled, weighed
--   by the project's ProgressRollupMode: working days spanned (Duration), planned hours (Effort),
--   budget (Budget), each summed up the tree for a parent, or 1 (Equal). A parent whose sub-items
--   are all cancelled reads its own requirements, else its status. Its own PercentComplete is not
--   read: internal.usp_KeyDeliverable_RollUp writes this function's answer there.
--   A weighted mean gives a missing weight the mean of the present ones (1 when none is present)
--   and is the plain mean when the weights add up to nothing.
-- IsSummary marks the items with sub-items. Callers: internal.usp_KeyDeliverable_RollUp and
-- usp_ProjectBaseline_Capture; earned value reads the leaves. Procs only; the application never
-- calls it. Bounded: both trees stop at 50 levels.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_KeyDeliverable_Progress
(
    @ProjectId INT
)
RETURNS @Result TABLE (
    KeyDeliverableId INT   NOT NULL PRIMARY KEY,
    Progress         FLOAT NOT NULL,
    IsSummary        BIT   NOT NULL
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
        ParentId         INT            NULL,
        Depth            INT            NOT NULL,
        IsSummary        BIT            NOT NULL DEFAULT 0,
        IsCancelled      BIT            NOT NULL,
        Stated           FLOAT          NULL,
        StatusProgress   FLOAT          NOT NULL,
        RequirementsProgress FLOAT      NULL,
        StartDate        DATE           NULL,
        Deadline         DATE           NULL,
        Hours            DECIMAL(19, 2) NULL,
        Budget           DECIMAL(19, 2) NULL,
        Weight           FLOAT          NULL,
        Progress         FLOAT          NULL
    );

    WITH live AS (
        SELECT KeyDeliverableId, ParentKeyDeliverableId
        FROM app.KeyDeliverable
        WHERE ProjectId = @ProjectId AND IsDeleted = 0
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

    UPDATE i SET IsSummary = 1
    FROM @Item AS i
    WHERE EXISTS (SELECT 1 FROM @Item AS c WHERE c.ParentId = i.KeyDeliverableId);

    -- Requirements: the allocated set of each item, read as a tree.
    DECLARE @Req TABLE (
        KeyDeliverableId INT   NOT NULL,
        RequirementId    INT   NOT NULL,
        ParentId         INT   NULL,
        IsMet            BIT   NOT NULL,
        Estimate         FLOAT NULL,
        Depth            INT   NOT NULL DEFAULT -1,
        Done             FLOAT NULL,
        Rolled           FLOAT NULL,
        PRIMARY KEY (KeyDeliverableId, RequirementId)
    );
    INSERT INTO @Req (KeyDeliverableId, RequirementId, ParentId, IsMet, Estimate)
    SELECT DISTINCT d.KeyDeliverableId, r.RequirementId, r.ParentRequirementId, r.IsMet,
           CAST(r.EstimateDays AS FLOAT)
    FROM app.RequirementDeliverable AS d
    JOIN app.Requirement AS r
        ON r.RequirementId = d.RequirementId AND r.IsDeleted = 0 AND d.LinkStatus <> 'Retired'
    JOIN @Item AS i ON i.KeyDeliverableId = d.KeyDeliverableId;

    UPDATE r SET ParentId = NULL
    FROM @Req AS r
    WHERE r.ParentId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM @Req AS p
                      WHERE p.KeyDeliverableId = r.KeyDeliverableId AND p.RequirementId = r.ParentId);

    WITH lvl AS (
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

    DECLARE @Level INT = ISNULL((SELECT MAX(Depth) FROM @Req), -1);
    WHILE @Level >= 0
    BEGIN
        UPDATE r SET
            Done   = CASE WHEN k.KeyDeliverableId IS NULL
                          THEN CASE WHEN r.IsMet = 1 THEN 100e0 ELSE 0e0 END
                          ELSE k.Done END,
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
                WHERE c.Depth = @Level + 1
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
            WHERE r.Depth = 0
        ) AS x
        GROUP BY x.KeyDeliverableId
    ) AS k ON k.KeyDeliverableId = i.KeyDeliverableId;

    -- Effort and budget roll up the tree, cancelled sub-items included, as the dates do.
    SET @Level = ISNULL((SELECT MAX(Depth) FROM @Item), -1);
    WHILE @Level >= 0
    BEGIN
        UPDATE i SET Hours = k.Hours, Budget = k.Budget
        FROM @Item AS i
        JOIN (
            SELECT ParentId, SUM(Hours) AS Hours, SUM(Budget) AS Budget
            FROM @Item
            WHERE Depth = @Level + 1
            GROUP BY ParentId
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

    INSERT INTO @Result (KeyDeliverableId, Progress, IsSummary)
    SELECT KeyDeliverableId, Progress, IsSummary
    FROM @Item;

    RETURN;
END;
GO
