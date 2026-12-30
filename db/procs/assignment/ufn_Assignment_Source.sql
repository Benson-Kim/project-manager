-- ufn_Assignment_Source — who each live record is assigned to, read from the record itself
-- (ADR-0083 Decision 5). The one place that knows how every register names its people, so the
-- assignment index (internal.usp_Assignment_SyncRecord), the stakeholder usage check and the
-- seeded catch-up all read the same answer.
-- One row per record and assignee handle: StakeholderId when the register points at a project
-- stakeholder, NULL when it points at a person or an account directly. PersonId is NULL when the
-- handle names nobody in the directory yet.
-- Status is the record's state reduced to Open, OnHold or Done. EffortHours is this person's share.
-- Filters: @EntityName ('app.<Table>'), @EntityId and @ProjectId, each NULL for all.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Assignment_Source
(
    @EntityName NVARCHAR(100),
    @EntityId   INT,
    @ProjectId  INT
)
RETURNS TABLE
AS
RETURN
    SELECT CAST(N'app.KeyDeliverable' AS NVARCHAR(100)) AS EntityName,
           kd.KeyDeliverableId AS EntityId,
           kd.ProjectId,
           s.PersonId,
           kda.StakeholderId,
           CAST(LEFT(kd.KeyRequirement, 300) AS NVARCHAR(300)) AS WorkTitle,
           CAST(kd.Deadline AS DATE) AS DueDate,
           CAST(CASE WHEN kd.[Status] = N'Completed' THEN N'Done' ELSE N'Open' END AS NVARCHAR(20)) AS [Status],
           CAST(COALESCE(kda.PlannedHours,
                         kd.PlannedHours * kda.AllocationPct / 100,
                         kd.PlannedHours / n.Assignees) AS DECIMAL(9, 2)) AS EffortHours,
           CAST(kda.AllocationPct AS DECIMAL(5, 2)) AS AllocationPct
    FROM app.KeyDeliverable AS kd
    JOIN app.Project AS p ON p.ProjectId = kd.ProjectId AND p.IsDeleted = 0
    JOIN app.KeyDeliverableAssignee AS kda ON kda.KeyDeliverableId = kd.KeyDeliverableId
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = kda.StakeholderId AND s.IsDeleted = 0
    CROSS APPLY (SELECT COUNT(*) AS Assignees FROM app.KeyDeliverableAssignee AS x
                 WHERE x.KeyDeliverableId = kd.KeyDeliverableId) AS n
    WHERE (@EntityName IS NULL OR @EntityName = N'app.KeyDeliverable')
      AND (@EntityId IS NULL OR kd.KeyDeliverableId = @EntityId)
      AND (@ProjectId IS NULL OR kd.ProjectId = @ProjectId)
      AND kd.IsDeleted = 0

    UNION ALL

    SELECT N'app.MeetingActionItem', mai.MeetingActionItemId, m.ProjectId,
           CASE WHEN mai.AssignedToStakeholderId IS NULL THEN mai.AssigneePersonId ELSE s.PersonId END,
           mai.AssignedToStakeholderId, LEFT(mai.[Action], 300), CAST(mai.DueDate AS DATE),
           CASE mai.[Status] WHEN 'completed' THEN N'Done' WHEN 'on-hold' THEN N'OnHold' ELSE N'Open' END,
           NULL, NULL
    FROM app.MeetingActionItem AS mai
    LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
    LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
    LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
    JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId) AND m.IsDeleted = 0
    JOIN app.Project AS p ON p.ProjectId = m.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = mai.AssignedToStakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingActionItem')
      AND (@EntityId IS NULL OR mai.MeetingActionItemId = @EntityId)
      AND (@ProjectId IS NULL OR m.ProjectId = @ProjectId)
      AND mai.IsDeleted = 0 AND (mai.AssignedToStakeholderId IS NOT NULL OR mai.AssigneePersonId IS NOT NULL)
      AND (mai.AgendaItemId IS NULL OR ag.IsDeleted = 0)
      AND (mai.DiscussionPointId IS NULL OR dp.IsDeleted = 0)

    UNION ALL

    SELECT N'app.MeetingActionFollowUp', fu.MeetingActionFollowUpId, m.ProjectId, s.PersonId,
           fu.AssignedToStakeholderId, LEFT(fu.FollowUp, 300), fu.DueDate,
           CASE mai.[Status] WHEN 'completed' THEN N'Done' WHEN 'on-hold' THEN N'OnHold' ELSE N'Open' END,
           NULL, NULL
    FROM app.MeetingActionFollowUp AS fu
    JOIN app.MeetingActionItem AS mai ON mai.MeetingActionItemId = fu.MeetingActionItemId AND mai.IsDeleted = 0
    LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
    LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
    LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
    JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId) AND m.IsDeleted = 0
    JOIN app.Project AS p ON p.ProjectId = m.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = fu.AssignedToStakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingActionFollowUp')
      AND (@EntityId IS NULL OR fu.MeetingActionFollowUpId = @EntityId)
      AND (@ProjectId IS NULL OR m.ProjectId = @ProjectId)
      AND fu.IsDeleted = 0 AND fu.AssignedToStakeholderId IS NOT NULL
      AND (mai.AgendaItemId IS NULL OR ag.IsDeleted = 0)
      AND (mai.DiscussionPointId IS NULL OR dp.IsDeleted = 0)

    UNION ALL

    SELECT N'app.BoardCard', c.BoardCardId, b.ProjectId, pe.PersonId, NULL, LEFT(c.Title, 300), c.DueDate,
           CASE WHEN col.Category = 'done' THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId
    LEFT JOIN app.Project AS p ON p.ProjectId = b.ProjectId
    LEFT JOIN app.Person AS pe ON pe.UserId = c.AssigneeUserId AND pe.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.BoardCard')
      AND (@EntityId IS NULL OR c.BoardCardId = @EntityId)
      AND (@ProjectId IS NULL OR b.ProjectId = @ProjectId)
      AND c.IsDeleted = 0 AND c.AssigneeUserId IS NOT NULL
      AND (b.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'app.ChecklistItem', ci.ChecklistItemId, ci.ProjectId, s.PersonId, ci.AssigneeStakeholderId,
           LEFT(ci.Title, 300), ci.DueDate,
           CASE WHEN ci.IsDone = 1 THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.ChecklistItem AS ci
    JOIN app.Checklist AS cl ON cl.ChecklistId = ci.ChecklistId AND cl.IsDeleted = 0
    LEFT JOIN app.Project AS p ON p.ProjectId = ci.ProjectId
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = ci.AssigneeStakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.ChecklistItem')
      AND (@EntityId IS NULL OR ci.ChecklistItemId = @EntityId)
      AND (@ProjectId IS NULL OR ci.ProjectId = @ProjectId)
      AND ci.IsDeleted = 0 AND ci.AssigneeStakeholderId IS NOT NULL
      AND (ci.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'app.Requirement', r.RequirementId, r.ProjectId, s.PersonId, r.OwnerStakeholderId,
           LEFT(r.Requirement, 300), NULL,
           CASE WHEN r.IsMet = 1 THEN N'Done' ELSE N'Open' END,
           CAST(r.EstimateDays * 8 AS DECIMAL(9, 2)), NULL
    FROM app.Requirement AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = r.OwnerStakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.Requirement')
      AND (@EntityId IS NULL OR r.RequirementId = @EntityId)
      AND (@ProjectId IS NULL OR r.ProjectId = @ProjectId)
      AND r.IsDeleted = 0 AND r.OwnerStakeholderId IS NOT NULL

    UNION ALL

    SELECT N'app.Decision', d.DecisionId, d.ProjectId, s.PersonId, d.OwnerStakeholderId,
           LEFT(d.Title, 300), NULL,
           CASE WHEN d.[Status] IN (N'Approved', N'Overturned') THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.Decision AS d
    JOIN app.Project AS p ON p.ProjectId = d.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = d.OwnerStakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.Decision')
      AND (@EntityId IS NULL OR d.DecisionId = @EntityId)
      AND (@ProjectId IS NULL OR d.ProjectId = @ProjectId)
      AND d.IsDeleted = 0 AND d.OwnerStakeholderId IS NOT NULL

    UNION ALL

    SELECT N'app.ParkingLotItem', pl.ParkingLotItemId, pl.ProjectId,
           CASE WHEN pl.StakeholderId IS NULL THEN pl.OwnerPersonId ELSE s.PersonId END, pl.StakeholderId,
           LEFT(pl.ParkingLotItem, 300), NULL,
           CASE WHEN pl.[Status] = N'Resolved' OR pl.IsStrikethrough = 1 THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.ParkingLotItem AS pl
    JOIN app.Project AS p ON p.ProjectId = pl.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = pl.StakeholderId AND s.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.ParkingLotItem')
      AND (@EntityId IS NULL OR pl.ParkingLotItemId = @EntityId)
      AND (@ProjectId IS NULL OR pl.ProjectId = @ProjectId)
      AND pl.IsDeleted = 0 AND (pl.StakeholderId IS NOT NULL OR pl.OwnerPersonId IS NOT NULL)

    UNION ALL

    SELECT N'app.RiskIssue', ri.RiskIssueId, ri.ProjectId, pe.PersonId, NULL,
           LEFT(ri.[Description], 300), CAST(ri.DueDate AS DATE),
           CASE WHEN ri.[Status] = N'Closed' THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.RiskIssue AS ri
    JOIN app.Project AS p ON p.ProjectId = ri.ProjectId AND p.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = ri.OwnerPersonId AND pe.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.RiskIssue')
      AND (@EntityId IS NULL OR ri.RiskIssueId = @EntityId)
      AND (@ProjectId IS NULL OR ri.ProjectId = @ProjectId)
      AND ri.IsDeleted = 0

    UNION ALL

    SELECT N'app.TodoItem', t.TodoItemId, t.ProjectId, pe.PersonId, NULL,
           LEFT(t.TodoItem, 300), CAST(t.DueDate AS DATE),
           CASE WHEN t.[Status] IN (N'Completed', N'Cancelled') THEN N'Done' ELSE N'Open' END,
           t.EffortHours, NULL
    FROM app.TodoItem AS t
    JOIN app.Person AS pe ON pe.PersonId = t.AssigneePersonId AND pe.IsDeleted = 0
    LEFT JOIN app.Project AS p ON p.ProjectId = t.ProjectId
    WHERE (@EntityName IS NULL OR @EntityName = N'app.TodoItem')
      AND (@EntityId IS NULL OR t.TodoItemId = @EntityId)
      AND (@ProjectId IS NULL OR t.ProjectId = @ProjectId)
      AND t.IsDeleted = 0
      AND (t.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'app.DailyActivity', da.DailyActivityId, da.ProjectId, pe.PersonId, NULL,
           LEFT(COALESCE(NULLIF(LTRIM(RTRIM(da.Task)), N''), da.MyActivity), 300), CAST(da.ActivityDate AS DATE),
           CASE WHEN da.[Status] IN (N'Completed', N'Cancelled') THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.DailyActivity AS da
    JOIN app.Person AS pe ON pe.PersonId = da.AssignedToPersonId AND pe.IsDeleted = 0
    LEFT JOIN app.Project AS p ON p.ProjectId = da.ProjectId
    WHERE (@EntityName IS NULL OR @EntityName = N'app.DailyActivity')
      AND (@EntityId IS NULL OR da.DailyActivityId = @EntityId)
      AND (@ProjectId IS NULL OR da.ProjectId = @ProjectId)
      AND da.IsDeleted = 0
      AND (da.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'app.QuestionAnswer', qa.QuestionAnswerId, qa.ProjectId, pe.PersonId, NULL,
           LEFT(qa.Question, 300), NULL,
           CASE WHEN NULLIF(LTRIM(RTRIM(CAST(qa.Answer AS NVARCHAR(4000)))), N'') IS NOT NULL THEN N'Done' ELSE N'Open' END,
           NULL, NULL
    FROM app.QuestionAnswer AS qa
    JOIN app.Project AS p ON p.ProjectId = qa.ProjectId AND p.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = qa.AssignedToPersonId AND pe.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.QuestionAnswer')
      AND (@EntityId IS NULL OR qa.QuestionAnswerId = @EntityId)
      AND (@ProjectId IS NULL OR qa.ProjectId = @ProjectId)
      AND qa.IsDeleted = 0

    UNION ALL

    SELECT N'app.FollowOnAction', f.FollowOnActionId, f.ProjectId, pe.PersonId, NULL,
           LEFT(f.Title, 300), f.TargetDate,
           CASE WHEN f.[Status] = N'Completed' THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.FollowOnAction AS f
    JOIN app.Project AS p ON p.ProjectId = f.ProjectId AND p.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = f.OwnerPersonId AND pe.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.FollowOnAction')
      AND (@EntityId IS NULL OR f.FollowOnActionId = @EntityId)
      AND (@ProjectId IS NULL OR f.ProjectId = @ProjectId)
      AND f.IsDeleted = 0

    UNION ALL

    SELECT N'app.Lesson', l.LessonId, l.ProjectId, pe.PersonId, NULL,
           LEFT(COALESCE(NULLIF(LTRIM(RTRIM(l.Recommendations)), N''), CONCAT(N'Lesson #', l.LessonId)), 300), NULL,
           CASE WHEN l.ActionStatus IN (N'Embedded', N'Closed') THEN N'Done' ELSE N'Open' END, NULL, NULL
    FROM app.Lesson AS l
    JOIN app.Project AS p ON p.ProjectId = l.ProjectId AND p.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = l.ActionOwnerPersonId AND pe.IsDeleted = 0
    WHERE (@EntityName IS NULL OR @EntityName = N'app.Lesson')
      AND (@EntityId IS NULL OR l.LessonId = @EntityId)
      AND (@ProjectId IS NULL OR l.ProjectId = @ProjectId)
      AND l.IsDeleted = 0;
GO
