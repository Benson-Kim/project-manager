-- ufn_SearchDocument_Source — what the search index should hold for each live record of the fifteen
-- indexed kinds (ADR-0091), read from the record itself. The one place that knows every kind's
-- title and snippet, so the writers (internal.usp_SearchDocument_Sync / _SyncProject) and the
-- seeded backfill all read the same answer.
--   * A record is live when it and its parents are not deleted and its project, if any, is live.
--   * Title is plain text, at most 300 characters ('#<id>' when the record has none). Snippet is
--     plain text from a plain-text column only, at most 1000 characters; a risk's description is
--     rich text, so its title is the description's text with the markup dropped.
--   * OwnerUserId is the creator: the only reader of a record with no project, and a to-do's owner.
--   * VisibilityScope is the record's own (a page follows its note), NULL where the kind has none.
--   * Nothing else: a save that changes none of these leaves the index row as it is.
-- Filters: @EntityName (one of the fifteen names), @EntityId and @ProjectId, each NULL for all.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_SearchDocument_Source
(
    @EntityName NVARCHAR(50),
    @EntityId   INT,
    @ProjectId  INT
)
RETURNS TABLE
AS
RETURN
    SELECT CAST(N'project' AS NVARCHAR(50)) AS EntityName,
           p.ProjectId AS EntityId,
           p.ProjectId,
           p.CreatedBy AS OwnerUserId,
           CAST(COALESCE(t.[Text], N'#' + CAST(p.ProjectId AS NVARCHAR(12))) AS NVARCHAR(300)) AS Title,
           CAST(NULL AS NVARCHAR(1000)) AS Snippet,
           CAST(NULL AS NVARCHAR(20)) AS VisibilityScope
    FROM app.Project AS p
    CROSS APPLY dbo.ufn_SearchDocument_Text(p.ProjectName, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'project')
      AND (@EntityId IS NULL OR p.ProjectId = @EntityId)
      AND (@ProjectId IS NULL OR p.ProjectId = @ProjectId)
      AND p.IsDeleted = 0

    UNION ALL

    SELECT N'key-deliverable', kd.KeyDeliverableId, kd.ProjectId, kd.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(kd.KeyDeliverableId AS NVARCHAR(12))),
           NULL,
           CAST(kd.VisibilityScope AS NVARCHAR(20))
    FROM app.KeyDeliverable AS kd
    JOIN app.Project AS p ON p.ProjectId = kd.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(kd.KeyRequirement, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'key-deliverable')
      AND (@EntityId IS NULL OR kd.KeyDeliverableId = @EntityId)
      AND (@ProjectId IS NULL OR kd.ProjectId = @ProjectId)
      AND kd.IsDeleted = 0

    UNION ALL

    SELECT N'requirement', r.RequirementId, r.ProjectId, r.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(r.RequirementId AS NVARCHAR(12))),
           s.[Text],
           NULL
    FROM app.Requirement AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(r.Requirement, 0, 300) AS t
    CROSS APPLY dbo.ufn_SearchDocument_Text(r.AcceptanceCriteria, 0, 1000) AS s
    WHERE (@EntityName IS NULL OR @EntityName = N'requirement')
      AND (@EntityId IS NULL OR r.RequirementId = @EntityId)
      AND (@ProjectId IS NULL OR r.ProjectId = @ProjectId)
      AND r.IsDeleted = 0

    UNION ALL

    SELECT N'risk-issue', ri.RiskIssueId, ri.ProjectId, ri.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(ri.RiskIssueId AS NVARCHAR(12))),
           NULL,
           CAST(ri.VisibilityScope AS NVARCHAR(20))
    FROM app.RiskIssue AS ri
    JOIN app.Project AS p ON p.ProjectId = ri.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(ri.[Description], 1, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'risk-issue')
      AND (@EntityId IS NULL OR ri.RiskIssueId = @EntityId)
      AND (@ProjectId IS NULL OR ri.ProjectId = @ProjectId)
      AND ri.IsDeleted = 0

    UNION ALL

    SELECT N'decision', d.DecisionId, d.ProjectId, d.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(d.DecisionId AS NVARCHAR(12))),
           NULL,
           NULL
    FROM app.Decision AS d
    JOIN app.Project AS p ON p.ProjectId = d.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(d.Title, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'decision')
      AND (@EntityId IS NULL OR d.DecisionId = @EntityId)
      AND (@ProjectId IS NULL OR d.ProjectId = @ProjectId)
      AND d.IsDeleted = 0

    UNION ALL

    SELECT N'meeting', m.MeetingId, m.ProjectId, m.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(m.MeetingId AS NVARCHAR(12))),
           s.[Text],
           CAST(m.VisibilityScope AS NVARCHAR(20))
    FROM app.Meeting AS m
    LEFT JOIN app.Project AS p ON p.ProjectId = m.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(m.[Subject], 0, 300) AS t
    CROSS APPLY dbo.ufn_SearchDocument_Text(m.[Location], 0, 1000) AS s
    WHERE (@EntityName IS NULL OR @EntityName = N'meeting')
      AND (@EntityId IS NULL OR m.MeetingId = @EntityId)
      AND (@ProjectId IS NULL OR m.ProjectId = @ProjectId)
      AND m.IsDeleted = 0
      AND (m.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'note', n.NoteId, n.ProjectId, n.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(n.NoteId AS NVARCHAR(12))),
           NULL,
           CAST(n.VisibilityScope AS NVARCHAR(20))
    FROM app.Note AS n
    LEFT JOIN app.Project AS p ON p.ProjectId = n.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(n.Title, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'note')
      AND (@EntityId IS NULL OR n.NoteId = @EntityId)
      AND (@ProjectId IS NULL OR n.ProjectId = @ProjectId)
      AND n.IsDeleted = 0
      AND (n.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'note-tab', nt.NoteTabId, n.ProjectId, n.CreatedBy,
           COALESCE(t.[Text], nn.[Text], N'#' + CAST(nt.NoteTabId AS NVARCHAR(12))),
           s.[Text],
           CAST(n.VisibilityScope AS NVARCHAR(20))
    FROM app.NoteTab AS nt
    JOIN app.Note AS n ON n.NoteId = nt.NoteId AND n.IsDeleted = 0
    LEFT JOIN app.Project AS p ON p.ProjectId = n.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(nt.Title, 0, 300) AS t
    CROSS APPLY dbo.ufn_SearchDocument_Text(n.Title, 0, 300) AS nn
    CROSS APPLY dbo.ufn_SearchDocument_Text(nt.SearchText, 0, 1000) AS s
    WHERE (@EntityName IS NULL OR @EntityName = N'note-tab')
      AND (@EntityId IS NULL OR nt.NoteTabId = @EntityId)
      AND (@ProjectId IS NULL OR n.ProjectId = @ProjectId)
      AND nt.IsDeleted = 0
      AND (n.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'board', b.BoardId, b.ProjectId, b.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(b.BoardId AS NVARCHAR(12))),
           s.[Text],
           NULL
    FROM app.Board AS b
    LEFT JOIN app.Project AS p ON p.ProjectId = b.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(b.[Name], 0, 300) AS t
    CROSS APPLY dbo.ufn_SearchDocument_Text(b.[Description], 0, 1000) AS s
    WHERE (@EntityName IS NULL OR @EntityName = N'board')
      AND (@EntityId IS NULL OR b.BoardId = @EntityId)
      AND (@ProjectId IS NULL OR b.ProjectId = @ProjectId)
      AND b.IsDeleted = 0
      AND (b.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'board-card', c.BoardCardId, b.ProjectId, c.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(c.BoardCardId AS NVARCHAR(12))),
           NULL,
           NULL
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    LEFT JOIN app.Project AS p ON p.ProjectId = b.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(c.Title, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'board-card')
      AND (@EntityId IS NULL OR c.BoardCardId = @EntityId)
      AND (@ProjectId IS NULL OR b.ProjectId = @ProjectId)
      AND c.IsDeleted = 0
      AND (b.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'todo-item', td.TodoItemId, td.ProjectId, td.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(td.TodoItemId AS NVARCHAR(12))),
           NULL,
           NULL
    FROM app.TodoItem AS td
    LEFT JOIN app.Project AS p ON p.ProjectId = td.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(td.TodoItem, 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'todo-item')
      AND (@EntityId IS NULL OR td.TodoItemId = @EntityId)
      AND (@ProjectId IS NULL OR td.ProjectId = @ProjectId)
      AND td.IsDeleted = 0
      AND (td.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'daily-activity', da.DailyActivityId, da.ProjectId, da.CreatedBy,
           COALESCE(tk.[Text], my.[Text], N'#' + CAST(da.DailyActivityId AS NVARCHAR(12))),
           CASE WHEN tk.[Text] IS NOT NULL THEN my.[Text] END,
           NULL
    FROM app.DailyActivity AS da
    LEFT JOIN app.Project AS p ON p.ProjectId = da.ProjectId
    CROSS APPLY dbo.ufn_SearchDocument_Text(da.Task, 0, 300) AS tk
    CROSS APPLY dbo.ufn_SearchDocument_Text(da.MyActivity, 0, 1000) AS my
    WHERE (@EntityName IS NULL OR @EntityName = N'daily-activity')
      AND (@EntityId IS NULL OR da.DailyActivityId = @EntityId)
      AND (@ProjectId IS NULL OR da.ProjectId = @ProjectId)
      AND da.IsDeleted = 0
      AND (da.ProjectId IS NULL OR p.IsDeleted = 0)

    UNION ALL

    SELECT N'assumption-constraint', ac.AssumptionConstraintId, ac.ProjectId, ac.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(ac.AssumptionConstraintId AS NVARCHAR(12))),
           NULL,
           NULL
    FROM app.AssumptionConstraint AS ac
    JOIN app.Project AS p ON p.ProjectId = ac.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(ac.[Description], 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'assumption-constraint')
      AND (@EntityId IS NULL OR ac.AssumptionConstraintId = @EntityId)
      AND (@ProjectId IS NULL OR ac.ProjectId = @ProjectId)
      AND ac.IsDeleted = 0

    UNION ALL

    SELECT N'objective', o.ObjectiveId, o.ProjectId, o.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(o.ObjectiveId AS NVARCHAR(12))),
           s.[Text],
           NULL
    FROM app.Objective AS o
    JOIN app.Project AS p ON p.ProjectId = o.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(o.ObjectiveText, 0, 300) AS t
    CROSS APPLY dbo.ufn_SearchDocument_Text(o.QMeasurable, 0, 1000) AS s
    WHERE (@EntityName IS NULL OR @EntityName = N'objective')
      AND (@EntityId IS NULL OR o.ObjectiveId = @EntityId)
      AND (@ProjectId IS NULL OR o.ProjectId = @ProjectId)
      AND o.IsDeleted = 0

    UNION ALL

    SELECT N'checklist', cl.ChecklistId, cl.ProjectId, cl.CreatedBy,
           COALESCE(t.[Text], N'#' + CAST(cl.ChecklistId AS NVARCHAR(12))),
           NULL,
           NULL
    FROM app.Checklist AS cl
    JOIN app.Project AS p ON p.ProjectId = cl.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(cl.[Name], 0, 300) AS t
    WHERE (@EntityName IS NULL OR @EntityName = N'checklist')
      AND (@EntityId IS NULL OR cl.ChecklistId = @EntityId)
      AND (@ProjectId IS NULL OR cl.ProjectId = @ProjectId)
      AND cl.IsDeleted = 0;
GO
