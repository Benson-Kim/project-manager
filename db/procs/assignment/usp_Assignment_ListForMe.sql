-- usp_Assignment_ListForMe — everything assigned to the signed-in person, across every project
-- (ADR-0083): "my work". "Me" is the person linked to the actor's account (Person.UserId); no
-- email is matched.
-- A row is returned only when the actor can still open it, checked here rather than trusted:
--   * the project is live and the actor holds a level on it (dbo.ufn_AccessLevel_Resolve), or the
--     record is in the shared space with no project;
--   * no per-person denial hides the record's section (dbo.ufn_Permission_CanRead);
--   * an external member never sees an Internal record (dbo.ufn_Visibility_CanSee).
-- A card, checklist item or activity and its to-do are one row: the to-do when the reader may open
-- it, else the record (with the to-do's date and hours, since the reader may read to-dos). When only
-- one of the two may be read, that one is listed. A to-do with no date takes the record's.
-- Open work only unless @IncludeDone = 1. Dated rows first, soonest first; at most 500 rows.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Assignment_ListForMe
    @ActorUserId INT,
    @IncludeDone BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    CREATE TABLE #Mine (
        AssignmentId INT            NOT NULL PRIMARY KEY,
        ProjectId    INT            NULL,
        ProjectName  NVARCHAR(255)  NULL,
        EntityName   NVARCHAR(100)  COLLATE DATABASE_DEFAULT NOT NULL,
        EntityId     INT            NOT NULL,
        WorkTitle    NVARCHAR(300)  COLLATE DATABASE_DEFAULT NOT NULL,
        DueDate      DATE           NULL,
        [Status]     NVARCHAR(50)   COLLATE DATABASE_DEFAULT NULL,
        EffortHours  DECIMAL(9, 2)  NULL,
        ReplacedById INT            NULL
    );
    INSERT INTO #Mine (AssignmentId, ProjectId, ProjectName, EntityName, EntityId, WorkTitle, DueDate,
                       [Status], EffortHours, ReplacedById)
    SELECT a.AssignmentId,
           a.ProjectId,
           pr.ProjectName,
           a.EntityName,
           a.EntityId,
           a.WorkTitle,
           a.DueDate,
           a.[Status],
           a.EffortHours,
           a.ReplacedById
    FROM app.Person AS me
    JOIN dbo.ufn_Assignment_Current() AS a ON a.PersonId = me.PersonId
    LEFT JOIN app.Project AS pr ON pr.ProjectId = a.ProjectId AND pr.IsDeleted = 0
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
    WHERE me.UserId = @ActorUserId AND me.IsDeleted = 0
      AND (a.ProjectId IS NULL OR pr.ProjectId IS NOT NULL)
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND vis.CanSee = 1
      AND (ISNULL(@IncludeDone, 0) = 1 OR a.[Status] <> N'Done');

    -- Pairs the reader has both halves of, and whether they may open the to-do.
    DECLARE @Pairs TABLE (SourceId INT NOT NULL PRIMARY KEY, TodoId INT NOT NULL, CanOpen BIT NOT NULL);
    INSERT INTO @Pairs (SourceId, TodoId, CanOpen)
    SELECT c.AssignmentId, t.AssignmentId, CASE WHEN own.AccessLevel IS NULL THEN 0 ELSE 1 END
    FROM #Mine AS c
    JOIN #Mine AS t ON t.AssignmentId = c.ReplacedById
    JOIN app.TodoItem AS item ON item.TodoItemId = t.EntityId
    CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, item.ProjectId, item.CreatedBy, item.AssigneePersonId) AS own;

    UPDATE t SET DueDate = c.DueDate
    FROM @Pairs AS p
    JOIN #Mine AS c ON c.AssignmentId = p.SourceId
    JOIN #Mine AS t ON t.AssignmentId = p.TodoId
    WHERE p.CanOpen = 1 AND t.DueDate IS NULL;

    UPDATE c SET DueDate = ISNULL(t.DueDate, c.DueDate), EffortHours = t.EffortHours
    FROM @Pairs AS p
    JOIN #Mine AS c ON c.AssignmentId = p.SourceId
    JOIN #Mine AS t ON t.AssignmentId = p.TodoId
    WHERE p.CanOpen = 0;

    DELETE m
    FROM #Mine AS m
    JOIN @Pairs AS p ON m.AssignmentId = CASE WHEN p.CanOpen = 1 THEN p.SourceId ELSE p.TodoId END;

    SELECT TOP (500)
           AssignmentId, ProjectId, ProjectName, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours
    FROM #Mine
    ORDER BY CASE WHEN DueDate IS NULL THEN 1 ELSE 0 END, DueDate, AssignmentId;
END;
GO
