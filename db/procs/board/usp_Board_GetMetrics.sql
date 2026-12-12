-- usp_Board_GetMetrics — how work flows across one board (ADR-0092), in four result sets:
--   1. LeadTimeP50, LeadTimeP85 (creation to completion) and CycleTimeP50, CycleTimeP85 (first leaving
--      the first column to completion), in days, over the cards completed in the range; a card with
--      no flow history (StartedAtUtc NULL) is counted from its creation. NULLs when none completed.
--   2. WeekStart (Monday), Completed: cards completed in each week of the range, empty weeks included.
--   3. BoardCardId, Title, ColumnName, AgeDays: the oldest 200 open cards (not in the last column),
--      aged from when they started, else from creation.
--   4. SprintId, Day, Remaining, IdealRemaining: one row per day of each sprint that overlaps the
--      range. Remaining is the story points of the sprint's cards not yet done at the end of that
--      day (an unestimated card counts one point; NULL for days still ahead); IdealRemaining falls
--      in a straight line from the sprint's total to zero on its last day. A card counts as done
--      from CompletedAtUtc, or, finished before flow was tracked, from when it was last changed.
--      Cards belong to the sprint they are in now.
-- "Completed" is app.BoardCard.CompletedAtUtc, stamped by dbo.usp_BoardCard_Move. Days are UTC.
-- @From and @To are dates, inclusive; NULL @To is today and NULL @From is 90 days before @To. The
--   range is at most two years (VALIDATION 50004).
-- Row-level access: Viewer on the board with 'boards:read' (dbo.usp_Board_AssertAccess). Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Board_GetMetrics
    @ActorUserId INT,
    @BoardId     INT,
    @From        DATE = NULL,
    @To          DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Board_AssertAccess
         @BoardId = @BoardId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'boards:read';

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @Today DATE = CAST(@Now AS DATE);
    SET @To = ISNULL(@To, @Today);
    SET @From = ISNULL(@From, DATEADD(DAY, -90, @To));
    IF @From > @To
        THROW 50004, N'VALIDATION:The range must start on or before the day it ends', 1;
    IF DATEDIFF(DAY, @From, @To) > 731
        THROW 50004, N'VALIDATION:A range covers at most two years', 1;

    DECLARE @FromUtc DATETIME2 = CAST(@From AS DATETIME2),
            @ToUtc   DATETIME2 = DATEADD(DAY, 1, CAST(@To AS DATETIME2));

    DECLARE @LastColumnId INT;
    SELECT TOP (1) @LastColumnId = BoardColumnId FROM app.BoardColumn
    WHERE BoardId = @BoardId AND IsDeleted = 0
    ORDER BY SortOrder DESC, BoardColumnId DESC;

    DECLARE @Done TABLE (
        BoardCardId    INT            PRIMARY KEY,
        CompletedAtUtc DATETIME2      NOT NULL,
        LeadDays       DECIMAL(12, 4) NOT NULL,
        CycleDays      DECIMAL(12, 4) NOT NULL
    );
    INSERT INTO @Done (BoardCardId, CompletedAtUtc, LeadDays, CycleDays)
    SELECT c.BoardCardId,
           c.CompletedAtUtc,
           IIF(c.CompletedAtUtc > c.CreatedAtUtc,
               DATEDIFF(MINUTE, c.CreatedAtUtc, c.CompletedAtUtc) / 1440.0, 0),
           IIF(c.CompletedAtUtc > COALESCE(c.StartedAtUtc, c.CreatedAtUtc),
               DATEDIFF(MINUTE, COALESCE(c.StartedAtUtc, c.CreatedAtUtc), c.CompletedAtUtc) / 1440.0, 0)
    FROM app.BoardCard AS c
    WHERE c.BoardId = @BoardId AND c.IsDeleted = 0
      AND c.CompletedAtUtc >= @FromUtc AND c.CompletedAtUtc < @ToUtc;

    SELECT CAST((SELECT TOP (1) PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY d.LeadDays) OVER ()
                 FROM @Done AS d) AS DECIMAL(10, 2)) AS LeadTimeP50,
           CAST((SELECT TOP (1) PERCENTILE_CONT(0.85) WITHIN GROUP (ORDER BY d.LeadDays) OVER ()
                 FROM @Done AS d) AS DECIMAL(10, 2)) AS LeadTimeP85,
           CAST((SELECT TOP (1) PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY d.CycleDays) OVER ()
                 FROM @Done AS d) AS DECIMAL(10, 2)) AS CycleTimeP50,
           CAST((SELECT TOP (1) PERCENTILE_CONT(0.85) WITHIN GROUP (ORDER BY d.CycleDays) OVER ()
                 FROM @Done AS d) AS DECIMAL(10, 2)) AS CycleTimeP85;

    WITH weeks AS (
        SELECT DATEADD(DAY, -(DATEDIFF(DAY, CAST('19000101' AS DATE), @From) % 7), @From) AS WeekStart
        UNION ALL
        SELECT DATEADD(DAY, 7, w.WeekStart) FROM weeks AS w WHERE DATEADD(DAY, 7, w.WeekStart) <= @To
    )
    SELECT w.WeekStart,
           (SELECT COUNT(*) FROM @Done AS d
            WHERE d.CompletedAtUtc >= CAST(w.WeekStart AS DATETIME2)
              AND d.CompletedAtUtc < DATEADD(DAY, 7, CAST(w.WeekStart AS DATETIME2))) AS Completed
    FROM weeks AS w
    ORDER BY w.WeekStart
    OPTION (MAXRECURSION 120);

    SELECT TOP (200)
           c.BoardCardId,
           c.Title,
           col.[Name] AS ColumnName,
           CAST(DATEDIFF(MINUTE, COALESCE(c.StartedAtUtc, c.CreatedAtUtc), @Now) / 1440.0 AS DECIMAL(10, 2)) AS AgeDays
    FROM app.BoardCard AS c
    JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId AND col.IsDeleted = 0
    WHERE c.BoardId = @BoardId AND c.IsDeleted = 0
      AND c.BoardColumnId <> @LastColumnId
    ORDER BY AgeDays DESC, c.BoardCardId;

    DECLARE @Sprint TABLE (
        SprintId  INT            PRIMARY KEY,
        StartDate DATE           NOT NULL,
        Days      INT            NOT NULL,
        Total     DECIMAL(12, 2) NOT NULL
    );
    INSERT INTO @Sprint (SprintId, StartDate, Days, Total)
    SELECT s.BoardSprintId,
           s.StartDate,
           IIF(DATEDIFF(DAY, s.StartDate, s.EndDate) > 366, 366, DATEDIFF(DAY, s.StartDate, s.EndDate)),
           (SELECT ISNULL(SUM(CAST(ISNULL(c.StoryPoints, 1) AS DECIMAL(12, 2))), 0)
            FROM app.BoardCard AS c
            WHERE c.BoardSprintId = s.BoardSprintId AND c.BoardId = @BoardId AND c.IsDeleted = 0)
    FROM app.BoardSprint AS s
    WHERE s.BoardId = @BoardId AND s.IsDeleted = 0
      AND s.StartDate <= @To AND s.EndDate >= @From;

    WITH n AS (
        SELECT 0 AS i
        UNION ALL
        SELECT n.i + 1 FROM n WHERE n.i < 366
    )
    SELECT sp.SprintId,
           DATEADD(DAY, n.i, sp.StartDate) AS [Day],
           CASE WHEN DATEADD(DAY, n.i, sp.StartDate) > @Today THEN NULL
                ELSE (SELECT ISNULL(SUM(CAST(ISNULL(c.StoryPoints, 1) AS DECIMAL(12, 2))), 0)
                      FROM app.BoardCard AS c
                      CROSS APPLY (SELECT COALESCE(c.CompletedAtUtc,
                                                   IIF(c.BoardColumnId = @LastColumnId,
                                                       COALESCE(c.UpdatedAtUtc, c.CreatedAtUtc), NULL)) AS DoneAtUtc) AS dn
                      WHERE c.BoardSprintId = sp.SprintId AND c.BoardId = @BoardId AND c.IsDeleted = 0
                        AND (dn.DoneAtUtc IS NULL
                             OR dn.DoneAtUtc >= DATEADD(DAY, n.i + 1, CAST(sp.StartDate AS DATETIME2)))) END AS Remaining,
           CAST(IIF(sp.Days = 0, 0, sp.Total * (sp.Days - n.i) / sp.Days) AS DECIMAL(12, 2)) AS IdealRemaining
    FROM @Sprint AS sp
    JOIN n ON n.i <= sp.Days
    ORDER BY sp.SprintId, [Day]
    OPTION (MAXRECURSION 400);
END;
GO
