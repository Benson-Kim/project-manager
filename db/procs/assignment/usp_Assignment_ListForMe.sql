-- usp_Assignment_ListForMe — everything assigned to the signed-in person, across every project
-- (ADR-0083): "my work". "Me" is the person linked to the actor's account (Person.UserId); no
-- email is matched.
-- A row is returned only when the actor can still open it, checked here rather than trusted:
--   * the project is live and the actor holds a level on it (dbo.ufn_AccessLevel_Resolve), or the
--     record is in the shared space with no project;
--   * no per-person denial hides the record's section (dbo.ufn_Permission_CanRead);
--   * an external member never sees an Internal record (dbo.ufn_Visibility_CanSee).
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

    SELECT TOP (500)
           a.AssignmentId,
           a.ProjectId,
           pr.ProjectName,
           a.EntityName,
           a.EntityId,
           a.WorkTitle,
           a.DueDate,
           a.[Status],
           a.EffortHours
    FROM app.Person AS me
    JOIN app.Assignment AS a ON a.PersonId = me.PersonId AND a.IsDeleted = 0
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
        END) AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, a.ProjectId,
        COALESCE(kd.VisibilityScope, ri.VisibilityScope, m.VisibilityScope)) AS vis
    WHERE me.UserId = @ActorUserId AND me.IsDeleted = 0
      AND (a.ProjectId IS NULL OR pr.ProjectId IS NOT NULL)
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND vis.CanSee = 1
      AND (ISNULL(@IncludeDone, 0) = 1 OR a.[Status] <> N'Done')
    ORDER BY CASE WHEN a.DueDate IS NULL THEN 1 ELSE 0 END, a.DueDate, a.AssignmentId;
END;
GO
