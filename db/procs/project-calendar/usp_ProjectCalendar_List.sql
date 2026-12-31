-- usp_ProjectCalendar_List — everything dated in one project between @From and @To, in one list
-- (ADR-0091): the project's calendar page and its subscription feed read the same answer.
-- ItemKind: todo, deliverable, milestone, meeting, action-item, sprint, board-card, risk-issue,
--   supplier-contract, holiday, absence. @Kinds narrows to a comma-separated subset (NULL = all).
-- An item is listed when its span (StartDate..EndDate) touches the window.
-- Access: Viewer on the project. Each kind also needs read permission on its section, and an
--   Internal deliverable, meeting (with its action items) or risk only reaches a reader who may see
--   Internal records. A to-do follows the to-do rule: its owner, or a Manager of the project.
-- Absences come from the team capacity rule (dbo.usp_NonWorkingDay_ListTeamCapacity): who and
--   which day only, never the note or whether it is a vacation or a day off.
-- @SharedOnly = 1 (a feed meant to leave the team) drops every Internal item and every absence.
-- Result: ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, Status,
--   VisibilityScope. Read only.
-- THROW 50004 for a window outside 1..1100 days or an unknown kind.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectCalendar_List
    @ActorUserId INT,
    @ProjectId   INT,
    @From        DATE,
    @To          DATE,
    @Kinds       NVARCHAR(300) = NULL,
    @SharedOnly  BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    IF @From IS NULL OR @To IS NULL OR @To < @From OR DATEDIFF(DAY, @From, @To) + 1 > 1100
        THROW 50004, N'VALIDATION:Choose a window of 1 to 1100 days', 1;
    IF @ProjectId IS NULL
        THROW 50004, N'VALIDATION:Project is required', 1;
    SET @SharedOnly = ISNULL(@SharedOnly, 0);

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @Want TABLE (Kind NVARCHAR(30) NOT NULL PRIMARY KEY);
    SET @Kinds = NULLIF(LTRIM(RTRIM(@Kinds)), N'');
    IF @Kinds IS NULL
        INSERT INTO @Want (Kind)
        VALUES (N'todo'), (N'deliverable'), (N'milestone'), (N'meeting'), (N'action-item'), (N'sprint'),
               (N'board-card'), (N'risk-issue'), (N'supplier-contract'), (N'holiday'), (N'absence');
    ELSE
    BEGIN
        INSERT INTO @Want (Kind)
        SELECT DISTINCT LOWER(LTRIM(RTRIM([value])))
        FROM STRING_SPLIT(@Kinds, N',')
        WHERE LTRIM(RTRIM([value])) <> N'';
        IF NOT EXISTS (SELECT 1 FROM @Want)
           OR EXISTS (SELECT 1 FROM @Want
                      WHERE Kind NOT IN (N'todo', N'deliverable', N'milestone', N'meeting', N'action-item',
                                         N'sprint', N'board-card', N'risk-issue', N'supplier-contract',
                                         N'holiday', N'absence'))
            THROW 50004, N'VALIDATION:Invalid calendar kind', 1;
    END;
    IF @SharedOnly = 1
        DELETE FROM @Want WHERE Kind = N'absence';

    DECLARE @ReadTodos BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'todo-items'));
    DECLARE @ReadDeliverables BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables'));
    DECLARE @ReadMeetings BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'meetings'));
    DECLARE @ReadBoards BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'boards'));
    DECLARE @ReadRisks BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'risks-issues'));
    DECLARE @ReadSuppliers BIT = (SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'suppliers'));
    DECLARE @SeeInternal BIT =
        CASE WHEN @SharedOnly = 1 THEN 0
             ELSE (SELECT CanSee FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, 'Internal'))
        END;

    DECLARE @Items TABLE (
        ItemKind        NVARCHAR(30)  NOT NULL,
        ItemId          INT           NOT NULL,
        Title           NVARCHAR(300) NULL,
        StartDate       DATE          NOT NULL,
        EndDate         DATE          NOT NULL,
        StartsAt        DATETIME2     NULL,
        EndsAt          DATETIME2     NULL,
        AllDay          BIT           NOT NULL,
        [Status]        NVARCHAR(50)  NULL,
        VisibilityScope NVARCHAR(20)  NULL
    );

    IF @ReadTodos = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'todo')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'todo', x.TodoItemId, x.Title, x.StartDay,
               CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END,
               x.ScheduledStart, x.ScheduledEnd,
               CASE WHEN x.ScheduledStart IS NULL THEN 1 ELSE 0 END,
               x.[Status], NULL
        FROM (
            SELECT t.TodoItemId,
                   LEFT(t.TodoItem, 300) AS Title,
                   CAST(COALESCE(t.ScheduledStart, t.StartDate, t.DueDate) AS DATE) AS StartDay,
                   -- A slot that ends at midnight belongs to the day it closes.
                   CAST(COALESCE(DATEADD(SECOND, -1, t.ScheduledEnd), t.DueDate, t.ScheduledStart, t.StartDate) AS DATE) AS EndDay,
                   CAST(t.ScheduledStart AS DATETIME2) AS ScheduledStart,
                   CAST(t.ScheduledEnd AS DATETIME2) AS ScheduledEnd,
                   LEFT(t.[Status], 50) AS [Status],
                   t.CreatedBy, t.AssigneePersonId
            FROM app.TodoItem AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
              AND COALESCE(t.ScheduledStart, t.StartDate, t.DueDate) IS NOT NULL
        ) AS x
        CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, @ProjectId, x.CreatedBy, x.AssigneePersonId) AS ta
        WHERE ta.AccessLevel IS NOT NULL
          AND x.StartDay <= @To
          AND (CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END) >= @From;

    IF @ReadDeliverables = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind IN (N'deliverable', N'milestone'))
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT x.Kind, x.KeyDeliverableId, x.Title, x.StartDay,
               CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END,
               NULL, NULL, 1, x.[Status], x.VisibilityScope
        FROM (
            SELECT CASE WHEN kd.IsMilestone = 1 THEN N'milestone' ELSE N'deliverable' END AS Kind,
                   kd.KeyDeliverableId,
                   LEFT(kd.KeyRequirement, 300) AS Title,
                   CAST(CASE WHEN kd.IsMilestone = 1 THEN dt.Deadline
                             ELSE COALESCE(dt.StartDate, dt.Deadline) END AS DATE) AS StartDay,
                   CAST(COALESCE(dt.Deadline, dt.StartDate) AS DATE) AS EndDay,
                   LEFT(kd.[Status], 50) AS [Status],
                   CAST(kd.VisibilityScope AS NVARCHAR(20)) AS VisibilityScope
            FROM app.KeyDeliverable AS kd
            CROSS APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, @ProjectId, kd.KeyDeliverableId,
                                                        kd.StartDate, kd.Deadline, 0) AS dt
            WHERE kd.ProjectId = @ProjectId AND kd.IsDeleted = 0
              AND (kd.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
              AND COALESCE(dt.StartDate, dt.Deadline) IS NOT NULL
              AND (kd.IsMilestone = 0 OR dt.Deadline IS NOT NULL)
        ) AS x
        JOIN @Want AS w ON w.Kind = x.Kind
        WHERE x.StartDay <= @To
          AND (CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END) >= @From;

    IF @ReadMeetings = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'meeting')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'meeting', m.MeetingId, LEFT(m.[Subject], 300),
               CAST(m.StartDate AS DATE), DATEADD(DAY, n.NightsOver, CAST(m.StartDate AS DATE)),
               CASE WHEN m.StartTime IS NULL THEN NULL
                    ELSE DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS TIME(0)), m.StartTime),
                                 CAST(CAST(m.StartDate AS DATE) AS DATETIME2)) END,
               CASE WHEN m.StartTime IS NULL OR m.EndTime IS NULL THEN NULL
                    ELSE DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS TIME(0)), m.EndTime),
                                 DATEADD(DAY, CASE WHEN m.EndTime < m.StartTime THEN 1 ELSE 0 END,
                                         CAST(CAST(m.StartDate AS DATE) AS DATETIME2))) END,
               CASE WHEN m.StartTime IS NULL THEN 1 ELSE 0 END,
               NULL,
               CAST(m.VisibilityScope AS NVARCHAR(20))
        FROM app.Meeting AS m
        -- An end earlier than the start is the next day's; one at midnight belongs to the day it closes.
        CROSS APPLY (SELECT CASE WHEN m.EndTime < m.StartTime AND m.EndTime > CAST('00:00' AS TIME(0))
                                 THEN 1 ELSE 0 END AS NightsOver) AS n
        WHERE m.ProjectId = @ProjectId AND m.IsDeleted = 0
          AND (m.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
          AND m.StartDate IS NOT NULL
          AND CAST(m.StartDate AS DATE) <= @To
          AND DATEADD(DAY, n.NightsOver, CAST(m.StartDate AS DATE)) >= @From;

    IF @ReadMeetings = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'action-item')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'action-item', ai.MeetingActionItemId, LEFT(ai.[Action], 300),
               CAST(ai.DueDate AS DATE), CAST(ai.DueDate AS DATE), NULL, NULL, 1,
               CAST(ai.[Status] AS NVARCHAR(50)),
               CAST(m.VisibilityScope AS NVARCHAR(20))
        FROM app.MeetingActionItem AS ai
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = ai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag
               ON ag.MeetingAgendaItemId = COALESCE(ai.AgendaItemId, dp.AgendaItemId)
        JOIN app.Meeting AS m
               ON m.MeetingId = COALESCE(ai.MeetingId, ag.MeetingId) AND m.IsDeleted = 0
        WHERE m.ProjectId = @ProjectId AND ai.IsDeleted = 0
          AND (m.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
          AND ai.DueDate IS NOT NULL
          AND CAST(ai.DueDate AS DATE) BETWEEN @From AND @To;

    IF @ReadBoards = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'sprint')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'sprint', s.BoardSprintId, LEFT(s.[Name], 300), s.StartDate,
               CASE WHEN s.EndDate < s.StartDate THEN s.StartDate ELSE s.EndDate END,
               NULL, NULL, 1, CAST(s.[State] AS NVARCHAR(50)), NULL
        FROM app.BoardSprint AS s
        JOIN app.Board AS b ON b.BoardId = s.BoardId AND b.IsDeleted = 0
        WHERE b.ProjectId = @ProjectId AND s.IsDeleted = 0
          AND s.StartDate <= @To
          AND (CASE WHEN s.EndDate < s.StartDate THEN s.StartDate ELSE s.EndDate END) >= @From;

    IF @ReadBoards = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'board-card')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'board-card', c.BoardCardId, LEFT(c.Title, 300), c.DueDate, c.DueDate, NULL, NULL, 1,
               LEFT(col.[Name], 50), NULL
        FROM app.BoardCard AS c
        JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
        LEFT JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId
        WHERE b.ProjectId = @ProjectId AND c.IsDeleted = 0
          AND c.DueDate BETWEEN @From AND @To;

    IF @ReadRisks = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'risk-issue')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'risk-issue', ri.RiskIssueId, txt.[Text], CAST(ri.DueDate AS DATE), CAST(ri.DueDate AS DATE),
               NULL, NULL, 1, LEFT(ri.[Status], 50), CAST(ri.VisibilityScope AS NVARCHAR(20))
        FROM app.RiskIssue AS ri
        CROSS APPLY dbo.ufn_SearchDocument_Text(ri.[Description], 1, 300) AS txt
        WHERE ri.ProjectId = @ProjectId AND ri.IsDeleted = 0
          AND (ri.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
          AND ri.DueDate IS NOT NULL
          AND CAST(ri.DueDate AS DATE) BETWEEN @From AND @To;

    IF @ReadSuppliers = 1 AND EXISTS (SELECT 1 FROM @Want WHERE Kind = N'supplier-contract')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'supplier-contract', x.SupplierId, x.Title, x.StartDay,
               CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END,
               NULL, NULL, 1, NULL, NULL
        FROM (
            SELECT sp.SupplierId,
                   LEFT(sp.SupplierName, 300) AS Title,
                   CAST(COALESCE(sp.ContractStartDate, sp.ContractEndDate) AS DATE) AS StartDay,
                   CAST(COALESCE(sp.ContractEndDate, sp.ContractStartDate) AS DATE) AS EndDay
            FROM app.Supplier AS sp
            WHERE sp.ProjectId = @ProjectId AND sp.IsDeleted = 0
              AND COALESCE(sp.ContractStartDate, sp.ContractEndDate) IS NOT NULL
        ) AS x
        WHERE x.StartDay <= @To
          AND (CASE WHEN x.EndDay < x.StartDay THEN x.StartDay ELSE x.EndDay END) >= @From;

    IF EXISTS (SELECT 1 FROM @Want WHERE Kind = N'holiday')
        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'holiday', d.NonWorkingDayId, d.Note, d.[Date], d.[Date], NULL, NULL, 1, NULL, NULL
        FROM app.NonWorkingDay AS d
        WHERE d.IsDeleted = 0 AND d.DayKind = N'holiday'
          AND d.[Date] BETWEEN @From AND @To;

    IF EXISTS (SELECT 1 FROM @Want WHERE Kind = N'absence')
    BEGIN
        DECLARE @Away TABLE (
            PersonId    INT           NULL,
            DisplayName NVARCHAR(200) NULL,
            [Date]      DATE          NOT NULL,
            Kind        NVARCHAR(20)  NOT NULL
        );
        INSERT INTO @Away (PersonId, DisplayName, [Date], Kind)
        EXEC dbo.usp_NonWorkingDay_ListTeamCapacity
             @ActorUserId = @ActorUserId, @ProjectId = @ProjectId, @From = @From, @To = @To;

        INSERT INTO @Items (ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope)
        SELECT N'absence', a.PersonId, LEFT(a.DisplayName, 300), a.[Date], a.[Date], NULL, NULL, 1, NULL, NULL
        FROM @Away AS a
        WHERE a.Kind = N'Unavailable' AND a.PersonId IS NOT NULL;
    END;

    SELECT ItemKind, ItemId, Title, StartDate, EndDate, StartsAt, EndsAt, AllDay, [Status], VisibilityScope
    FROM @Items
    WHERE @SharedOnly = 0 OR ISNULL(VisibilityScope, N'') <> N'Internal'
    ORDER BY StartDate, CASE WHEN StartsAt IS NULL THEN 0 ELSE 1 END, StartsAt, ItemKind, ItemId;
END;
GO
